import {
  BoundingSphere,
  Cartesian3,
  Cartesian4,
  Cartographic,
  ComponentDatatype,
  IndexDatatype,
  PrimitiveType,
} from "@cesium/core";
import Buffer from "../Renderer/Buffer.js";
import BufferUsage from "../Renderer/BufferUsage.js";
import DrawCommand from "../Renderer/DrawCommand.js";
import Pass from "../Renderer/Pass.js";
import RenderState from "../Renderer/RenderState.js";
import VertexArray from "../Renderer/VertexArray.js";
import TerrainQuantization from "../Core/TerrainQuantization.js";
import SceneMode from "./SceneMode.js";

/** @import FrameState from "./FrameState.js"; */
/** @import GlobeSurfaceShaderSet from "./GlobeSurfaceShaderSet.js"; */
/** @import GlobeSurfaceTile from "./GlobeSurfaceTile.js"; */
/** @import QuadtreeTile from "./QuadtreeTile.js"; */

const attributeLocations = {
  position3DAndHeight: 0,
  textureCoordAndEncodedNormals: 1,
};

/**
 * Creates a vertex array and bounding volume for a I3D surface mesh.
 *
 * @private
 * @param {object} context The renderer context.
 * @param {object} mesh The surface mesh description.
 * @param {Cartesian3} center The tile rendered mesh center.
 * @param {object} mesh.textureCoordinates The texture coordinates of the mesh.
 * @param {object[]} mesh.positions The mesh positions.
 * @param {number[]} mesh.indices The mesh indices.
 * @returns {object|undefined} The mesh resources, or undefined when the mesh is empty.
 */
function createSurfaceMesh(context, mesh, center) {
  const positions = mesh.positions;
  const length = positions.length;
  if (length < 2 || !mesh.indices || mesh.indices.length < 3) {
    return undefined;
  }

  const positionAttribute = new Float32Array(length * 4);
  const textureAttribute = new Float32Array(length * 3);
  const textureCoordinates = mesh.textureCoordinates;

  for (let i = 0; i < length; i++) {
    const position = positions[i];
    const positionOffset = i * 4;
    positionAttribute[positionOffset] = position.x - center.x;
    positionAttribute[positionOffset + 1] = position.y - center.y;
    positionAttribute[positionOffset + 2] = position.z - center.z;
    positionAttribute[positionOffset + 3] = Cartographic.fromCartesian(
      position,
    ).height;

    const textureCoordinate = textureCoordinates[i];
    const textureOffset = i * 3;
    textureAttribute[textureOffset] = textureCoordinate.x;
    textureAttribute[textureOffset + 1] = textureCoordinate.y;
    textureAttribute[textureOffset + 2] = mesh.webMercatorTs
      ? mesh.webMercatorTs[i]
      : 0;
  }

  const indices = IndexDatatype.createTypedArray(length, mesh.indices);
  const positionBuffer = Buffer.createVertexBuffer({
    context: context,
    typedArray: positionAttribute,
    usage: BufferUsage.STATIC_DRAW,
  });
  const textureBuffer = Buffer.createVertexBuffer({
    context: context,
    typedArray: textureAttribute,
    usage: BufferUsage.STATIC_DRAW,
  });
  const indexBuffer = Buffer.createIndexBuffer({
    context: context,
    typedArray: indices,
    usage: BufferUsage.STATIC_DRAW,
    indexDatatype: IndexDatatype.fromTypedArray(indices),
  });

  return {
    vertexArray: new VertexArray({
      context: context,
      attributes: [
        {
          index: attributeLocations.position3DAndHeight,
          vertexBuffer: positionBuffer,
          componentsPerAttribute: 4,
          componentDatatype: ComponentDatatype.FLOAT,
          normalize: false,
        },
        {
          index: attributeLocations.textureCoordAndEncodedNormals,
          vertexBuffer: textureBuffer,
          componentsPerAttribute: 3,
          componentDatatype: ComponentDatatype.FLOAT,
          normalize: false,
        },
      ],
      indexBuffer: indexBuffer,
    }),
    count: indices.length,
    boundingSphere: BoundingSphere.fromPoints(positions),
  };
}

/**
 * Creates custom globe shader options for a I3D surface mesh.
 *
 * @private
 * @param {FrameState} frameState The frame state.
 * @param {GlobeSurfaceTile} surfaceTile The surface tile.
 * @param {number} numberOfDayTextures The number of day textures.
 * @returns {object} The shader options.
 */
function createCustomShaderOptions(frameState, surfaceTile, numberOfDayTextures) {
  return {
    frameState: frameState,
    surfaceTile: surfaceTile,
    numberOfDayTextures: numberOfDayTextures,
    applyBrightness: false,
    applyContrast: false,
    applyHue: false,
    applySaturation: false,
    applyGamma: false,
    applyAlpha: false,
    applyDayNightAlpha: false,
    applySplit: false,
    hasImageryLayerCutout: false,
    colorToAlpha: false,
    enableLighting: false,
    dynamicAtmosphereLighting: false,
    dynamicAtmosphereLightingFromSun: false,
    showGroundAtmosphere: false,
    perFragmentGroundAtmosphere: false,
    hasVertexNormals: false,
    useWebMercatorProjection: false,
    enableFog: false,
    enableClippingPlanes: false,
    clippingPlanes: undefined,
    enableClippingPolygons: false,
    clippingPolygons: undefined,
    clippedByBoundaries: false,
    colorCorrect: false,
    highlightFillTile: false,
    hasWaterMask: false,
    showReflectiveOcean: false,
    showOceanWaves: false,
    hasGeodeticSurfaceNormals: false,
    hasExaggeration: false,
    showUndergroundColor: false,
    translucent: false,
    i3dSurfaceCustom: true,
  };
}

/**
 * Creates a uniform map override that samples a single texture for a surface mesh.
 *
 * @private
 * @param {object} sourceUniformMap The source uniform map.
 * @param {Texture} texture The texture to sample.
 * @returns {object} The new uniform map.
 */
function createTextureUniformMap(sourceUniformMap, texture) {
  return {
    ...sourceUniformMap,
    u_dayTextures: function () {
      return [texture];
    },
    u_dayTextureCount: function () {
      return 1;
    },
    u_dayTextureTranslationAndScale: function () {
      return [new Cartesian4(0, 0, 1, 1)];
    },
    u_dayTextureTexCoordsRectangle: function () {
      return [new Cartesian4(0, 0, 1, 1)];
    },
    u_dayTextureUseWebMercatorT: function () {
      return [false];
    },
    u_dayTextureAlpha: function () {
      return [1];
    },
    u_dayTextureOneOverGamma: function () {
      return [1];
    },
    u_dayTextureSplit: function () {
      return [0];
    },
  };
}

const meshEncoding = {
  quantization: TerrainQuantization.NONE,
  getAttributeLocations: function () {
    return attributeLocations;
  },
};

/**
 * Builds and caches draw commands for I3D surface meshes that are rendered
 * on top of the globe surface.
 *
 * @private
 */
class SurfaceI3DCommands {
  constructor() {
    this._i3dTiles = new Map();
    this._i3dRenderStates = new WeakMap();
  }

  /**
   * Builds the draw commands for the I3D surface meshes of a tile.
   *
   * @param {QuadtreeTile} tile The quadtree tile.
   * @param {FrameState} frameState The frame state.
   * @param {object} surfaceMeshes The surface meshes returned by the render extension.
   * @param {Cartesian3} center The center of the rendered tile mesh.
   * @param {object} sourceUniformMap The tile uniform map.
   * @param {GlobeSurfaceShaderSet} surfaceShaderSet The surface shader set.
   * @param {object} passState The globe surface pass state.
   * @param {RenderState} renderState The globe render state for this pass.
   * @param {number} dayTextureIndex The day texture index of this pass.
   * @returns {DrawCommand[]} The draw commands.
   */
  getI3DCommands(
    tile,
    frameState,
    surfaceMeshes,
    center,
    sourceUniformMap,
    surfaceShaderSet,
    passState,
    renderState,
    dayTextureIndex,
  ) {
    let tileEntry = this._i3dTiles.get(tile);
    if (!surfaceMeshes || !surfaceMeshes.i3dMeshes.length) {
      this.destroyI3DTile(tile);
      return [];
    }

    if (
      !tileEntry ||
      tileEntry.revision !== surfaceMeshes.i3dRevision ||
      tileEntry.surface !== tile.data
    ) {
      this.destroyI3DTile(tile);
      tileEntry = {
        revision: surfaceMeshes.i3dRevision,
        surface: tile.data,
        items: [],
      };
      this._i3dTiles.set(tile, tileEntry);
      tileEntry.destroy = () => {
        if (this._i3dTiles.get(tile) === tileEntry) {
          for (const item of tileEntry.items) {
            item.vertexArray.destroy();
          }
          this._i3dTiles.delete(tile);
          if (tileEntry.surface._i3dSurfaceResources === tileEntry) {
            tileEntry.surface._i3dSurfaceResources = undefined;
          }
        }
      };
      tile.data._i3dSurfaceResources = tileEntry;

      try {
        for (const mesh of surfaceMeshes.i3dMeshes) {
          const meshResources = createSurfaceMesh(
            frameState.context,
            mesh,
            center,
          );
          if (meshResources) {
            tileEntry.items.push({
              ...meshResources,
              mesh: mesh,
              commands: [],
              shaderTiles: [],
              options: [],
            });
          }
        }
      } catch (error) {
        tileEntry.destroy();
        throw error;
      }
    }

    const commands = [];
    for (const item of tileEntry.items) {
      const mesh = item.mesh;
      const isTextureMesh = mesh.i3dMaterial === "texture";
      const texture = mesh.i3dTexture;
      if (
        isTextureMesh &&
        (dayTextureIndex !== 0 || !texture || texture.isDestroyed())
      ) {
        continue;
      }

      let command = item.commands[dayTextureIndex];
      if (!command) {
        command = item.commands[dayTextureIndex] = new DrawCommand({
          owner: tile,
          cull: true,
          boundingVolume: item.boundingSphere,
          primitiveType: PrimitiveType.TRIANGLES,
          vertexArray: item.vertexArray,
          count: item.count,
          pass: Pass.GLOBE,
          castShadows: false,
          receiveShadows: true,
        });
        item.shaderTiles[dayTextureIndex] = {
          renderedMesh: {
            encoding: meshEncoding,
          },
        };
      }

      const options = (item.options[dayTextureIndex] ??=
        createCustomShaderOptions(
          frameState,
          item.shaderTiles[dayTextureIndex],
          isTextureMesh ? 1 : passState.numberOfDayTextures,
        ));
      options.frameState = frameState;
      if (!isTextureMesh) {
        Object.assign(options, passState);
      }

      command.shaderProgram = surfaceShaderSet.getShaderProgram(options);

      if (isTextureMesh) {
        command.renderState = RenderState.fromCache({
          depthTest: {
            enabled: true,
          },
          depthMask: true,
          cull: {
            enabled: false,
          },
        });
      } else {
        let cachedRenderState = this._i3dRenderStates.get(renderState);
        if (!cachedRenderState) {
          cachedRenderState = RenderState.fromCache({
            ...RenderState.getState(renderState),
            cull: {
              enabled: false,
            },
          });
          this._i3dRenderStates.set(renderState, cachedRenderState);
        }
        command.renderState = cachedRenderState;
      }

      if (isTextureMesh) {
        if (item.texture !== texture || item.sourceUniformMap !== sourceUniformMap) {
          item.uniformMap = createTextureUniformMap(
            sourceUniformMap,
            texture,
          );
          item.texture = texture;
          item.sourceUniformMap = sourceUniformMap;
        }
        command.uniformMap = item.uniformMap;
      } else {
        command.uniformMap = sourceUniformMap;
      }

      if (frameState.mode === SceneMode.SCENE3D) {
        command.boundingVolume = item.boundingSphere;
      } else {
        command.boundingVolume = BoundingSphere.fromRectangleWithHeights2D(
          tile.rectangle,
          frameState.mapProjection,
          tile.data.tileBoundingRegion.minimumHeight,
          tile.data.tileBoundingRegion.maximumHeight,
          command.boundingVolume === item.boundingSphere
            ? undefined
            : command.boundingVolume,
        );
        Cartesian3.fromElements(
          command.boundingVolume.center.z,
          command.boundingVolume.center.x,
          command.boundingVolume.center.y,
          command.boundingVolume.center,
        );
      }

      command.dirty = true;
      commands.push(command);
    }

    return commands;
  }

  /**
   * Releases the cached resources for a tile.
   *
   * @param {QuadtreeTile} tile The quadtree tile.
   */
  destroyI3DTile(tile) {
    this._i3dTiles.get(tile)?.destroy();
  }

  /**
   * Releases all cached resources.
   */
  destroy() {
    for (const tileEntry of this._i3dTiles.values()) {
      tileEntry.destroy();
    }
  }
}

export default SurfaceI3DCommands;
