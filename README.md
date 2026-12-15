# Minecraft Mod Manager

## Building

Building requires Node.js 25.5.0 or newer for `--build-sea`. With nvm, run
`nvm use` to select the recommended Node 26 version (install it with
`nvm install` if needed), then run `pnpm build`. The executable is written
to `dist/mod_manager`.

## Fabric server updates

Choose **Update Fabric Server**, select a Minecraft version, and enter the server directory. The manager downloads the official Fabric server launcher using the newest stable compatible Fabric Loader and installer. Its default filename includes all three versions. Stop the server first.

Existing JARs are kept, and a file with the same name is never overwritten. If `run.sh` in the server directory has a recognizable literal Fabric launcher reference, the manager shows the proposed change and asks before updating it. Otherwise, or if you decline, update the startup command yourself. The manager updates its configured Minecraft version and loader after downloading; this does not by itself change what the server starts.

## Mod compatibility

Choose **Check Mod Compatibility** and select a Minecraft version to see whether each manager-tracked Modrinth mod has any version tagged for that Minecraft version and Fabric. Failed lookups are reported as unknown.

This is an availability report, not a guarantee that the currently installed mod version will work. It does not check untracked JARs, specific Fabric Loader version requirements, dependencies, or runtime compatibility.
