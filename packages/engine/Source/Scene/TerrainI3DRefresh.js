import { Rectangle, defined } from "@cesium/core";
import Request from "../Core/Request.js";
import RequestType from "../Core/RequestType.js";
import GlobeSurfaceTile from "./GlobeSurfaceTile.js";
import QuadtreeTileLoadState from "./QuadtreeTileLoadState.js";
import TerrainState from "./TerrainState.js";

/** @import FrameState from "./FrameState.js"; */
/** @import GlobeSurfaceTileProvider from "./GlobeSurfaceTileProvider.js"; */
/** @import TerrainProvider from "../Core/TerrainProvider.js"; */
/** @import QuadtreeTile from "./QuadtreeTile.js"; */

/**
 * Replaces the terrain data of loaded tiles without removing the displayed
 * surface. The replacement is committed atomically once every tile in the
 * requested rectangles has a new surface.
 *
 * @private
 */
class TerrainI3DRefresh {
  /**
   * @param {GlobeSurfaceTileProvider} surface The globe surface tile provider.
   * @param {TerrainProvider} provider The candidate terrain provider.
   * @param {object} [options] Refresh options.
   * @param {Rectangle[]} [options.i3dRectangles] The rectangles to refresh.
   * @param {number} [options.i3dMaximumTiles=2048] The maximum number of tiles to refresh.
   * @param {number} [options.i3dMaximumBytes=134217728] The maximum number of terrain bytes to keep.
   * @param {number} [options.i3dMaximumRequests=4] The maximum number of simultaneous tile requests.
   * @param {number} [options.i3dTimeout=60000] The timeout in milliseconds.
   * @param {function} [options.commitI3DTerrain] Called synchronously before the replacement is committed.
   */
  constructor(surface, provider, options) {
    this.surface = surface;
    this.provider = provider;
    this.options = options;
    this.entries = new Map();
    this.bytes = 0;
    this.maximumTiles = options.i3dMaximumTiles ?? 2048;
    this.maximumBytes = options.i3dMaximumBytes ?? 128 * 1024 * 1024;
    this.maximumRequests = options.i3dMaximumRequests ?? 4;
    this.started = Date.now();
    this.timeout = options.i3dTimeout ?? 60000;
    if (
      ![this.maximumTiles, this.maximumRequests].every(
        (value) => Number.isInteger(value) && value > 0,
      ) ||
      ![this.maximumBytes, this.timeout].every(
        (value) => Number.isFinite(value) && value > 0,
      )
    ) {
      throw new Error(
        "地形刷新预算必须为有限正数，瓦片数与并发数必须为整数",
      );
    }
    this.promise = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
  }

  /**
   * Advances the refresh. Called once per frame.
   *
   * @param {FrameState} frameState The frame state.
   */
  update(frameState) {
    if (this.finished) {
      return;
    }

    try {
      if (Date.now() - this.started > this.timeout) {
        throw new Error("地形刷新超时；旧地表已保留");
      }

      const seenTiles = new Set();
      this.surface.quadtree.forEachLoadedTile((tile) => {
        if (!defined(tile.data) || !this.intersects(tile.rectangle)) {
          return;
        }
        seenTiles.add(tile);
        let entry = this.entries.get(tile);
        if (!entry || entry.original !== tile.data) {
          if (entry) {
            this.release(entry);
          }
          this.entries.set(tile, {
            tile: tile,
            original: tile.data,
          });
        }
      });

      for (const [tile, entry] of this.entries) {
        if (!seenTiles.has(tile)) {
          this.release(entry);
          this.entries.delete(tile);
        }
      }

      if (this.entries.size > this.maximumTiles) {
        throw new Error("地形刷新瓦片数超过预算；旧地表已保留");
      }

      let loadingCount = [...this.entries.values()].filter(
        (entry) => entry.loading,
      ).length;
      const startTime = Date.now();
      for (const entry of this.entries.values()) {
        if (Date.now() - startTime > 6) {
          break;
        }
        if (entry.error) {
          throw entry.error;
        }
        if (!entry.data && !entry.loading && loadingCount < this.maximumRequests) {
          this.request(entry);
          if (entry.loading) {
            loadingCount++;
          }
        }
        if (entry.data && !entry.mesh && !entry.loading) {
          const meshPromise = entry.data.createMesh({
            tilingScheme: this.provider.tilingScheme,
            x: entry.tile.x,
            y: entry.tile.y,
            level: entry.tile.level,
            exaggeration: frameState.verticalExaggeration,
            exaggerationRelativeHeight:
              frameState.verticalExaggerationRelativeHeight,
            throttle: true,
          });
          if (defined(meshPromise)) {
            entry.loading = true;
            Promise.resolve(meshPromise).then(
              (mesh) => {
                entry.loading = false;
                if (!this.finished && this.entries.get(entry.tile) === entry) {
                  entry.mesh = mesh;
                }
              },
              (error) => {
                entry.loading = false;
                entry.error = error;
              },
            );
          }
        }
        if (entry.mesh && !entry.surface) {
          const size =
            entry.mesh.vertices.byteLength + entry.mesh.indices.byteLength;
          if (this.bytes + size > this.maximumBytes) {
            throw new Error("地形刷新双缓冲超过字节预算；旧地表已保留");
          }
          const surface = new GlobeSurfaceTile();
          surface.terrainData = entry.data;
          surface.mesh = entry.mesh;
          surface.terrainState = TerrainState.READY;
          surface.vertexArray = GlobeSurfaceTile._createVertexArrayForMesh(
            frameState.context,
            entry.mesh,
          );
          entry.surface = surface;
          entry.bytes = size;
          this.bytes += size;
        }
      }

      if (
        [...this.entries.values()].every((entry) => defined(entry.surface))
      ) {
        this.commit(frameState);
      }
    } catch (error) {
      this.cancel(error);
    }
  }

  /**
   * @param {Rectangle} rectangle The tile rectangle.
   * @returns {boolean} True when the tile intersects the configured refresh rectangles.
   */
  intersects(rectangle) {
    const rectangles = this.options.i3dRectangles;
    return (
      !rectangles ||
      rectangles.some((refreshRectangle) =>
        defined(Rectangle.intersection(refreshRectangle, rectangle)),
      )
    );
  }

  /**
   * @param {object} entry The refresh entry.
   */
  request(entry) {
    const request = new Request({
      throttle: true,
      throttleByServer: true,
      type: RequestType.TERRAIN,
    });
    const promise = this.provider.requestTileGeometry(
      entry.tile.x,
      entry.tile.y,
      entry.tile.level,
      request,
    );
    if (defined(promise)) {
      entry.request = request;
      entry.loading = true;
      Promise.resolve(promise).then(
        (terrainData) => {
          entry.loading = false;
          if (!this.finished && this.entries.get(entry.tile) === entry) {
            entry.data = terrainData;
          }
        },
        (error) => {
          entry.loading = false;
          entry.error = error;
        },
      );
    }
  }

  /**
   * @param {FrameState} frameState The frame state.
   */
  commit(frameState) {
    this.options.commitI3DTerrain?.();

    const quadtree = this.surface.quadtree;
    for (const entry of this.entries.values()) {
      const { tile, original, surface } = entry;
      original.request?.cancel();
      surface.imagery = original.imagery;
      original.imagery = [];
      surface.vectorData = original.vectorData;
      original.vectorData = undefined;
      surface.clippingPolygonData = original.clippingPolygonData;
      original.clippingPolygonData = undefined;
      tile.data = surface;
      tile.state = QuadtreeTileLoadState.LOADING;
      tile.renderable = true;
      tile.upsampledFromParent = false;
      tile.clearPositionCache();
      for (const customData of tile.customData) {
        customData.level = -1;
      }
      tile._customDataIterator = undefined;
      quadtree._tileToUpdateHeights.push(tile);
      surface.updateExaggeration(tile, frameState, quadtree);
      original.freeResources();
      entry.surface = undefined;
    }

    this.finished = true;
    this.entries.clear();
    this.resolve(true);
  }

  /**
   * @param {object} entry The refresh entry.
   */
  release(entry) {
    entry.request?.cancel();
    if (entry.surface) {
      entry.surface.freeResources();
      entry.surface = undefined;
      this.bytes -= entry.bytes;
    }
  }

  /**
   * @param {Error} [error] The error that cancelled the refresh.
   */
  cancel(error) {
    if (this.finished) {
      return;
    }
    this.finished = true;
    for (const entry of this.entries.values()) {
      this.release(entry);
    }
    this.entries.clear();
    if (error) {
      this.reject(error);
    } else {
      this.resolve(false);
    }
  }
}

export default TerrainI3DRefresh;
