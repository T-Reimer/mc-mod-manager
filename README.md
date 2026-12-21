# Minecraft Mod Manager

The Linux `mod_manager` executable manages mods and the Minecraft server from
the directory containing the executable. It requires `tmux` and Java on the
server; Node.js is not needed after building.

## Build and install

Building requires Node.js 25.5.0 or newer for `--build-sea`. With nvm, run
`nvm use` to select the recommended Node 26 version (install it with
`nvm install` if needed), then run `pnpm build`. The executable is written to
`dist/mod_manager`.

Copy it into the Minecraft server directory and run it once interactively.
Select the server JAR when prompted. The manager saves the JAR, resolved Java
path, default JVM arguments (`-Xmx2G`) and server arguments (`nogui`) in
`mod-config.json`. The executable's directory is used as the server directory.
When running from source, `MC_DIR` overrides the current working directory for
the server files.

## Server commands

```text
mod_manager start
mod_manager stop [--force]
mod_manager restart [--if-running]
mod_manager status
mod_manager attach
mod_manager cmd [--if-running] "say hello"
mod_manager logs [-n 100] [-f]
mod_manager cron
```

`start` creates a detached tmux session and does nothing if it is already
running. `stop` sends `stop` to Minecraft and waits up to 120 seconds;
`--force` kills the tmux session after a timeout. `status` prints `running` or
`stopped` and exits with status 3 when stopped. `attach` opens the server
console; use `Ctrl-b d` to detach. In tmux copy mode, press `Ctrl-b [` to
scroll, then `q` to return. The session also enables mouse-wheel scrollback.
`logs` reads or follows `logs/latest.log`.

The server restarts immediately if Java exits or the `stop` command is entered
in the console. Pressing Ctrl-C in the console restarts Java. Five Java exits
within two minutes stop the supervisor to prevent a boot loop.

## Cron

Run `mod_manager cron` interactively to install or remove host-reboot startup,
the daily restart, and its one-minute chat warning. The installer edits only
its lines inside the marked crontab block, keeps other entries, and backs up
the previous crontab to `.mod-manager/crontab.bak`. Cron commands run as the
same user that installed them. Cron cannot gracefully stop Minecraft during
host shutdown; run `mod_manager stop` before a planned reboot, or use a
systemd unit with `ExecStop` instead of the reboot cron job.

To upgrade, upload the new executable under a temporary name and rename it
over the old one after upload. Restart the server after upgrading so the
supervisor uses the new version.

## Fabric server updates

Choose **Update Fabric Server**, select a Minecraft version and server
directory, then confirm the download. The manager downloads the official
Fabric server launcher using the newest stable compatible Fabric Loader and
installer. Existing JARs are kept, and a file with the same name is never
overwritten. The selected launcher is saved as `server.jar` in the manager
configuration; `run.sh` is no longer modified.

## Mod compatibility

Choose **Check Mod Compatibility** and select a Minecraft version to see
whether each manager-tracked Modrinth mod has any version tagged for that
Minecraft version and Fabric. Failed lookups are reported as unknown.

This is an availability report, not a guarantee that the currently installed
mod version will work. It does not check untracked JARs, specific Fabric
Loader version requirements, dependencies, or runtime compatibility.
