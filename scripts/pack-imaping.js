// @ts-check

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const requiredBuildFiles = ["index.js", "index.cjs", "Cesium.js"];
const requiredBuildDirs = ["Assets", "ThirdParty", "Widgets", "Workers"];
const optionalRootDocs = ["LICENSE.md", "README.md"];

/**
 * Prints CLI usage instructions.
 */
function printHelp() {
  console.log(`Usage: node scripts/pack-imaping.js [options]

Options:
  --name <name>        Package name (default: "@imaping/cesium")
  --version <version>  Package version (default: version in root package.json)
  --out-dir <dir>      Output directory for the .tgz archive (default: repo root)
  --no-pack            Only stage Build/imaping-cesium without running npm pack
  --help               Show this help message`);
}

/**
 * Parses CLI arguments.
 *
 * @param {string[]} argv
 * @param {string} defaultVersion
 * @returns {{
 *   packageName: string,
 *   version: string,
 *   outDir: string,
 *   shouldPack: boolean,
 *   showHelp: boolean,
 * }}
 */
function parseArgs(argv, defaultVersion) {
  let packageName = "@imaping/cesium";
  let version = defaultVersion;
  let rawOutDir = repoRoot;
  let shouldPack = true;
  let showHelp = false;

  /**
   * Reads the required value following a flag.
   *
   * @param {string} flag
   * @param {number} index
   * @returns {string}
   */
  function readValue(flag, index) {
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for option ${flag}.`);
    }
    return value;
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      showHelp = true;
    } else if (arg === "--no-pack") {
      shouldPack = false;
    } else if (arg === "--name") {
      packageName = readValue(arg, i);
      i++;
    } else if (arg === "--version") {
      version = readValue(arg, i);
      i++;
    } else if (arg === "--out-dir") {
      rawOutDir = readValue(arg, i);
      i++;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    packageName,
    version,
    outDir: path.resolve(repoRoot, rawOutDir),
    shouldPack,
    showHelp,
  };
}

/**
 * Validates that all required build artifacts and declaration files exist.
 *
 * @param {string} sourceBuildDir
 * @param {string} sourceTypesPath
 * @returns {string[]} List of missing paths relative to repo root
 */
function findMissingArtifacts(sourceBuildDir, sourceTypesPath) {
  /** @type {string[]} */
  const missing = [];

  for (const fileName of requiredBuildFiles) {
    const fullPath = path.join(sourceBuildDir, fileName);
    if (!existsSync(fullPath)) {
      missing.push(path.relative(repoRoot, fullPath));
    }
  }

  for (const dirName of requiredBuildDirs) {
    const fullPath = path.join(sourceBuildDir, dirName);
    if (!existsSync(fullPath)) {
      missing.push(path.relative(repoRoot, fullPath));
    }
  }

  if (!existsSync(sourceTypesPath)) {
    missing.push(path.relative(repoRoot, sourceTypesPath));
  }

  return missing;
}

/**
 * Runs `npm pack` inside the staging directory.
 *
 * @param {string} stageDir
 * @param {string} outDir
 * @returns {number}
 */
function runNpmPack(stageDir, outDir) {
  const npmExecPath = process.env.npm_execpath;
  const canRunWithNode =
    typeof npmExecPath === "string" &&
    /\.(?:js|cjs|mjs)$/i.test(npmExecPath) &&
    existsSync(npmExecPath);

  const result = canRunWithNode
    ? spawnSync(
        process.execPath,
        [npmExecPath, "pack", "--pack-destination", outDir],
        {
          cwd: stageDir,
          stdio: "inherit",
        },
      )
    : spawnSync("npm", ["pack", "--pack-destination", outDir], {
        cwd: stageDir,
        stdio: "inherit",
        shell: process.platform === "win32",
      });

  if (result.error) {
    console.error(`Failed to run npm pack: ${result.error.message}`);
    return 1;
  }

  return result.status ?? 1;
}

function main() {
  const rootPackageJsonPath = path.join(repoRoot, "package.json");
  const rootPackageJson = JSON.parse(
    readFileSync(rootPackageJsonPath, "utf8"),
  );

  let options;
  try {
    options = parseArgs(process.argv.slice(2), rootPackageJson.version);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    printHelp();
    process.exit(1);
  }

  if (options.showHelp) {
    printHelp();
    process.exit(0);
  }

  const { packageName, version, outDir, shouldPack } = options;
  const sourceBuildDir = path.join(repoRoot, "Build", "Cesium");
  const sourceTypesPath = path.join(repoRoot, "Source", "Cesium.d.ts");
  const stageDir = path.join(repoRoot, "Build", "imaping-cesium");
  const stageBuildDir = path.join(stageDir, "Build", "Cesium");

  const missing = findMissingArtifacts(sourceBuildDir, sourceTypesPath);
  if (missing.length > 0) {
    console.error("Missing required build artifacts:");
    for (const item of missing) {
      console.error(`  - ${item}`);
    }
    console.error(
      "Please run `npm run build-release && npm run build-ts` (or `npm run release-imaping`) first.",
    );
    process.exit(1);
  }

  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageBuildDir, { recursive: true });

  for (const fileName of requiredBuildFiles) {
    cpSync(
      path.join(sourceBuildDir, fileName),
      path.join(stageBuildDir, fileName),
    );
  }

  for (const dirName of requiredBuildDirs) {
    cpSync(
      path.join(sourceBuildDir, dirName),
      path.join(stageBuildDir, dirName),
      { recursive: true },
    );
  }

  cpSync(sourceTypesPath, path.join(stageBuildDir, "Cesium.d.ts"));

  for (const docName of optionalRootDocs) {
    const docPath = path.join(repoRoot, docName);
    if (existsSync(docPath)) {
      cpSync(docPath, path.join(stageDir, docName));
    }
  }

  const publishPackageJson = {
    name: packageName,
    version,
    description:
      "CesiumJS custom build for @imaping/i3d (standalone Build/Cesium bundle without @cesium/* dependencies).",
    homepage: rootPackageJson.homepage,
    license: rootPackageJson.license ?? "Apache-2.0",
    author: rootPackageJson.author,
    keywords: [
      "imaping",
      "i3d",
      "cesium",
      "3D",
      "webgl",
      "geospatial",
      "map",
      "globe",
    ],
    type: "module",
    main: "./Build/Cesium/index.cjs",
    module: "./Build/Cesium/index.js",
    types: "./Build/Cesium/Cesium.d.ts",
    exports: {
      ".": {
        types: "./Build/Cesium/Cesium.d.ts",
        import: "./Build/Cesium/index.js",
        require: "./Build/Cesium/index.cjs",
      },
      "./Build/*": "./Build/*",
      "./package.json": "./package.json",
    },
    files: ["Build/Cesium/**", "LICENSE.md", "README.md"],
    sideEffects: [
      "./Build/Cesium/ThirdParty/**/*",
      "./Build/Cesium/Widgets/**/*.css",
      "./Build/Cesium/Workers/*",
    ],
    dependencies: {},
    devDependencies: {},
    publishConfig: {
      access: "public",
    },
  };

  writeFileSync(
    path.join(stageDir, "package.json"),
    `${JSON.stringify(publishPackageJson, null, 2)}\n`,
    "utf8",
  );

  console.log(`Staged standalone package at: ${stageDir}`);

  if (!shouldPack) {
    console.log(
      "Skipped npm pack (--no-pack). To publish directly, run `npm publish` inside the staging directory.",
    );
    return;
  }

  mkdirSync(outDir, { recursive: true });
  const tarballName = `${packageName.replace(/^@/, "").replaceAll("/", "-")}-${version}.tgz`;
  const tarballPath = path.join(outDir, tarballName);
  rmSync(tarballPath, { force: true });

  const exitCode = runNpmPack(stageDir, outDir);
  if (exitCode !== 0) {
    process.exit(exitCode);
  }

  console.log(`Created tarball: ${tarballPath}`);
  console.log(
    `To publish to npm directly, run \`npm publish\` inside: ${stageDir}`,
  );
}

main();
