# Plan: turn mc-mod-manager into a Minecraft server manager

## Goal

One Linux binary, copied into the Minecraft directory, that replaces `run.sh`, `attach.sh` and `tmux-session.sh`, and works both interactively and from cron.

Requirements on the server: `tmux` and `java`. Node is not needed.

## CLI

| Command                                   | Behaviour                                                                    |
| ----------------------------------------- | ---------------------------------------------------------------------------- |
| `mod_manager`                             | Existing menu, plus server actions                                           |
| `mod_manager start`                       | Start in a detached tmux session. No-op (exit 0) if already running          |
| `mod_manager stop [--force]`              | Send `stop`, wait up to 120 s. `--force` kills the session after the timeout |
| `mod_manager restart [--if-running]`      | `stop`, then `start`. With the flag, do nothing if stopped                   |
| `mod_manager cron`                        | Choose which cron jobs to install or remove                                  |
| `mod_manager status`                      | `running` or `stopped`. Exit 0 if running, 3 if stopped                      |
| `mod_manager attach`                      | Open the console (`Ctrl-b d` to detach)                                      |
| `mod_manager cmd [--if-running] "say hi"` | Send one console command                                                     |
| `mod_manager logs [-n 100] [-f]`          | Show or follow `logs/latest.log`                                             |
| `mod_manager supervise`                   | Internal: the restart loop that runs inside tmux                             |

Only the menu, `attach` and `cron` may prompt. Everything else must run without a TTY and return a non-zero exit code on failure.

## Design

### 1. Paths

- Server directory = the directory containing the binary: `dirname(process.execPath)` when `isSea()` (from `node:sea`) is true.
- In development, use `MC_DIR` or the current directory.
- `process.chdir(serverDir)` first thing. This makes `./mod-config.json` and `./mods` work under cron.

### 2. Session name

- `basename(serverDir)`, with `.` and `:` replaced by `_`.
- `/home/trevor/minecraft` gives `minecraft`, matching the current session.
- Target exactly: `=name` for session commands, `=name:` for `send-keys`.

### 3. Supervisor (replaces run.sh)

`start` creates a tmux session running `<binary> supervise`. The supervisor:

- Spawns Java with `stdio: "inherit"`, so the console behaves as it does now.
- On exit, restarts immediately, unless `.mod-manager/stop-requested` exists. No countdown or keypress.
- Traps `SIGINT`, so `Ctrl-C` stops Java but leaves the supervisor alive to restart it.
- Treats `SIGTERM`/`SIGHUP` as a stop request.
- Boot loop protection: if Java exits 5 times within 2 minutes, stop restarting, log why and end the session.
- Writes `.mod-manager/state.json` and `logs/manager.log`.

`start` clears the stop flag, then confirms the session is still alive a few seconds later.

`stop` writes the flag, sends `stop` if Java is running, and waits for the session to disappear.

### 4. Config

Add to `mod-config.json`:

```json
{
  "server": {
    "java": "/usr/bin/java",
    "jvmArgs": ["-Xmx2G"],
    "jar": "fabric-server-mc.26.4-loader.0.20.1-launcher.1.1.2.jar",
    "serverArgs": ["nogui"]
  }
}
```

- Change the Fabric updater to set `server.jar` instead of editing `run.sh`.
- Stop overwriting a config that fails to parse: fall back to defaults only when the file is missing (`ENOENT`).

**First run: choose the server jar**

- List the `.jar` files in the server directory (not `mods/`), newest modified first, and ask which one runs the server.
- Save the choice with defaults `-Xmx2G` and `nogui`. Resolve the full Java path, because cron's `PATH` is minimal.
- If there are no jars, or none is selected, treat the server as not installed. Point to the Fabric install option.
- `start` and `restart` refuse to run if no jar is configured or the file is missing. They exit non-zero and never prompt.

### 5. tmux scrollback

Scrolling works through tmux's copy mode: `Ctrl-b [`, then arrows or PageUp, and `q` to leave.

To get mouse wheel scrolling and more history, create the session like this:

```sh
tmux start-server \; set-option -g history-limit 50000 \; \
  new-session -d -s minecraft -c /home/trevor/minecraft '/home/trevor/minecraft/mod_manager supervise'
tmux set-option -t =minecraft: mouse on
```

- `history-limit` only applies to panes created after it is set. `-g` also affects your other new tmux panes on that server.

**Banner** (run after creating the session; assumes the `Ctrl-b` prefix):

```sh
tmux set-option -t =minecraft: status on
tmux set-option -t =minecraft: status-position top
tmux set-option -t =minecraft: status-style 'bg=yellow,fg=black'
tmux set-option -t =minecraft: status-left-length 120
tmux set-option -t =minecraft: status-left ' Detach: Ctrl-b then d  |  Scroll: mouse wheel, q to return  |  Ctrl-C RESTARTS server '
tmux set-option -t =minecraft: status-right ''
tmux set-option -w -t =minecraft: window-status-format ''
tmux set-option -w -t =minecraft: window-status-current-format ''
```

- With mouse mode on, use Shift (Option in some Mac terminals) to select text the normal way.
- Call tmux with `execFile`/`spawn` and argument arrays. Quote the binary path in the supervise command.
- If `$TMUX` is set, `attach` should use `switch-client`.

### 6. Logs and commands

- `cmd`: `send-keys -l -- <text>`, then `send-keys Enter`. Refuse if Java is not running.
- `cmd` does not return the server's reply; read it with `logs`. Add RCON later only if replies are needed.
- `logs -f`: poll the file and reopen it when it is rotated or truncated.

### 7. Cron

`mod_manager cron` (also in the menu as **Install cron jobs**) shows a multiselect list. Items already installed are pre-ticked.

| Item                                               | Cron line                                                                    |
| -------------------------------------------------- | ---------------------------------------------------------------------------- |
| Start on host reboot                               | `@reboot '<binary>' start`                                                   |
| Restart warning, 1 minute before the daily restart | `29 4 * * * '<binary>' cmd --if-running 'say Server restarting in 1 minute'` |
| Daily restart (ask for the time, default 04:30)    | `30 4 * * * '<binary>' restart --if-running`                                 |

The result looks like this:

```cron
# -MOD_MANAGER- start
@reboot '/home/trevor/minecraft/mod_manager' start
29 4 * * * '/home/trevor/minecraft/mod_manager' cmd --if-running 'say Server restarting in 1 minute'
30 4 * * * '/home/trevor/minecraft/mod_manager' restart --if-running
# -MOD_MANAGER- end
```

- `--if-running` stops the daily job from starting a server you stopped on purpose. For `cmd`, it exits 0 silently if the server is stopped.
- The warning needs the daily restart: ticking it also ticks the restart, and unticking the restart removes it.
- Compute the warning time from the restart time, including wrap-around (00:00 gives `59 23`).
- Read with `crontab -l` and write with `crontab -`. Treat "no crontab for user" as empty; abort on any other read error.
- Change only this binary's lines inside the markers. Keep everything else, including lines for another server.
- Append the block if it is missing. Abort if the markers are unpaired or duplicated.
- Unticking an item removes it. Remove the markers when the block is empty. Cancelling the prompt changes nothing.
- Save the previous crontab to `.mod-manager/crontab.bak` before writing.
- Single-quote the binary path, and refuse paths containing `'` or `%` (`%` is special in cron).
- Run it as the same user you SSH in as, so `attach` finds the session.
- Cron does not stop the server cleanly on host shutdown. Run `mod_manager stop` before a planned reboot, or use a systemd unit with `ExecStop` (then leave the reboot item unticked).

### 8. Build and deploy

- Keep the current esbuild + `node --build-sea` pipeline.
- If you build on macOS, Windows or a different CPU type, set `"executable"` in `sea-config.json` to a Linux Node binary of the **same version**, matching the VPS CPU. Keep `useCodeCache` and `useSnapshot` off.
- Upload under a temporary name, then rename, so a running binary is not overwritten:

```sh
scp dist/mod_manager vps:/home/trevor/minecraft/mod_manager.new
ssh vps 'cd /home/trevor/minecraft && chmod +x mod_manager.new && mv mod_manager.new mod_manager'
```

- Restart the server after upgrading so the supervisor uses the new version.

## Code layout

```
src/index.ts             argument parsing, then menu or command
src/paths.ts             server directory, session name
src/server/tmux.ts       tmux wrappers
src/server/supervise.ts  restart loop
src/server/control.ts    start, stop, restart, status, attach, cmd
src/server/logs.ts       tail and follow
src/server/cron.ts       crontab block and job picker
```

Use `node:` prefixes for built-in imports. Parse arguments with `parseArgs` from `node:util`.

Move the startup mod version lookup so it only runs for mod actions.

## Order of work

- [ ] Paths, argument parsing, lazy mod lookup
- [ ] Config changes and first-run jar selection
- [ ] Supervisor, `start`, `stop`, `status`
- [ ] `attach`, `restart`, scrollback and banner
- [ ] `cmd`, `logs`, menu entries
- [ ] Cron installer, with tests for the block editing
- [ ] Point the Fabric updater at `server.jar`
- [ ] Tests, using a fake Java script that reads `stop` from stdin
- [ ] README: install, cron, upgrade

## Done when

- `start` works from `env -i` (simulates cron) and after a real reboot.
- `stop` saves and exits without triggering a restart.
- Typing `stop` in the console or `/stop` in-game restarts immediately.
- Five quick exits within 2 minutes end the loop.
- With no jar selected, `start` fails with a clear message.
- A second `start` does not launch a second server.
- Running the cron installer twice leaves one block and keeps unrelated lines.
- Players see the warning in game chat 1 minute before the scheduled restart.

## Migration

1. Back up the server directory.
2. Stop the current server and close the old tmux session.
3. Upload the binary, run it once and select the server jar.
4. Test `start`, `attach`, `stop`, then run `mod_manager cron`.
5. Delete the three old scripts.
