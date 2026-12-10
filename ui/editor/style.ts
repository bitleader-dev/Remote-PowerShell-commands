export const css = `
:root {
  --bg: var(--orca-background, #1b1d21);
  --fg: var(--orca-foreground, #e6e8eb);
  --card: var(--orca-card, #22252a);
  --line: var(--orca-border, #30343b);
  --mute: var(--orca-muted-foreground, #8b929c);
  --pri: var(--orca-primary, #5b8cff);
  --pri-fg: var(--orca-primary-foreground, #fff);
  --err: var(--orca-destructive, #f85149);
  --ok: #3fb950;
  --warn: #d29922;
  --run: #58a6ff;
  --term-bg: #0c2340;
  --mono: var(--orca-font-mono, Consolas, monospace);
  --left: 46%;
  --top: 50%;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body { background: var(--bg); color: var(--fg); font: 12px/1.45 var(--orca-font-sans, "Segoe UI", "Malgun Gothic", sans-serif); overflow: hidden; }
button, select, input, textarea { font: inherit; color: var(--fg); background: var(--card); border: 1px solid var(--line); border-radius: 5px; }
a { color: var(--fg); text-decoration: none; }
a:hover { text-decoration: underline; }
button { padding: 3px 8px; cursor: pointer; white-space: nowrap; }
button:disabled { opacity: .45; cursor: default; }
button.p { background: var(--pri); border-color: var(--pri); color: var(--pri-fg); }
button.d { color: var(--err); }
button.s { padding: 1px 6px; }
select, input, textarea { padding: 3px 6px; }
textarea { width: 100%; resize: vertical; }
input.invalid { border-color: var(--err); }
.field-err { font-size: 11px; margin-top: 2px; }
.mono { font-family: var(--mono); font-size: 11px; }
.mute { color: var(--mute); } .ok { color: var(--ok); } .warn { color: var(--warn); } .err { color: var(--err); } .run { color: var(--run); }
.sp { flex: 1; }
.row { display: flex; align-items: center; gap: 6px; margin: 3px 0; flex-wrap: wrap; }
.app { display: flex; flex-direction: column; height: 100vh; }
.top { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid var(--line); }
.top b { font-size: 13px; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--mute); }
.dot.on { background: var(--ok); } .dot.busy { background: var(--run); }
.main { flex: 1; display: grid; grid-template-columns: var(--left) 5px 1fr; min-height: 0; }
.left { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
.vsplit { background: var(--line); cursor: col-resize; }
.right { display: grid; grid-template-rows: var(--top) 5px 1fr; min-height: 0; min-width: 0; }
.hsplit { background: var(--line); cursor: row-resize; }
.tabs { display: flex; border-bottom: 1px solid var(--line); padding: 0 6px; }
.tabs button { border: none; border-bottom: 2px solid transparent; border-radius: 0; background: none; color: var(--mute); padding: 6px 9px; }
.tabs button.on { color: var(--fg); border-color: var(--pri); }
.body { flex: 1; overflow: auto; padding: 8px 10px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 7px; padding: 8px; margin-bottom: 8px; }
.bar { height: 5px; background: var(--line); border-radius: 3px; overflow: hidden; flex: 1; }
.bar i { display: block; height: 100%; background: var(--run); }
.bar.stopped i { background: var(--err); } .bar.completed i { background: var(--ok); }
.q { list-style: none; margin: 0; padding: 0; }
.q li { background: var(--card); border: 1px solid var(--line); border-radius: 7px; padding: 6px 8px; margin-bottom: 6px; }
.q li.running, .q li.rebooting { border-color: var(--run); }
.q li.failed { border-color: var(--err); }
.q li.disabled { opacity: .55; }
.q li[data-drag] { cursor: grab; }
.q.sorting li { transition: transform .18s ease; }
.q.sorting li.lifted { transition: none; position: relative; z-index: 2; box-shadow: 0 6px 18px rgba(0,0,0,.45); border-color: var(--pri); }
body.dragging, body.dragging * { cursor: grabbing !important; user-select: none; }
.q .head { display: flex; align-items: center; gap: 6px; }
.q .grip { color: var(--mute); cursor: grab; user-select: none; }
.q .no { color: var(--mute); width: 18px; text-align: right; }
.q .name { font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.q .sub { margin-left: 46px; }
.q .times { display: flex; gap: 10px; flex-wrap: wrap; color: var(--mute); font-size: 11px; }
.q .times b { color: var(--fg); font-weight: normal; }
.pill { font-size: 10px; padding: 1px 6px; border-radius: 9px; border: 1px solid var(--line); color: var(--mute); white-space: nowrap; }
.pill.passed { border-color: var(--ok); color: var(--ok); }
.pill.failed { border-color: var(--err); color: var(--err); }
.pill.running, .pill.rebooting { border-color: var(--run); color: var(--run); }
.pill.skipped, .pill.cancelled { border-color: var(--warn); color: var(--warn); }
.fail { background: color-mix(in srgb, var(--err) 12%, transparent); border: 1px solid var(--err); border-radius: 6px; padding: 6px 8px; margin: 6px 0 0 46px; }
.form label { display: block; color: var(--mute); margin: 6px 0 2px; }
.form input, .form select { width: 100%; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.errors { border-color: var(--err); }
.pane { display: flex; flex-direction: column; min-height: 0; }
.ph { display: flex; align-items: center; gap: 5px; padding: 5px 10px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.term { flex: 1; overflow: auto; background: var(--term-bg); color: #e8eef5; font: 12px/1.5 var(--mono); padding: 8px 10px; white-space: pre-wrap; word-break: break-all; }
.term .in { color: #fff; } .term .er { color: #ff9b94; } .term .sy { color: #9fb4cc; }
.cmdline { display: flex; flex-direction: column; gap: 4px; padding: 6px 10px; background: var(--term-bg); border-top: 1px solid var(--line); }
.cmdline .prompt { color: #9fb4cc; overflow-wrap: anywhere; }
.cmdrow { display: flex; gap: 6px; }
.cmdline input { flex: 1; font-family: var(--mono); background: #0a1c33; border-color: #24406a; color: #e8eef5; }
.log { flex: 1; overflow: auto; background: color-mix(in srgb, var(--bg) 70%, black); font: 11px/1.55 var(--mono); padding: 6px 10px; white-space: pre-wrap; word-break: break-all; }
.files { width: 100%; border-collapse: collapse; }
.files td { padding: 3px 4px; border-bottom: 1px solid var(--line); }
.files tr.pick { cursor: pointer; }
.files tr.sel td { background: color-mix(in srgb, var(--pri) 18%, transparent); }
.files tr.entry { user-select: none; }
.hist td { padding: 3px 4px; border-bottom: 1px solid var(--line); cursor: pointer; }
.notice { padding: 6px 10px; border-bottom: 1px solid var(--line); }
[hidden] { display: none !important; }
button.fold { border: none; background: none; padding: 0 2px; margin-right: -4px; font-size: 13px; color: var(--mute); }
button.fold:hover { color: var(--fg); }
@media (max-width: 899px) {
  .main { grid-template-columns: 1fr; grid-template-rows: auto auto; overflow: auto; }
  .vsplit, .hsplit { display: none; }
  .right { grid-template-rows: 320px 320px; }
  .right.folding { grid-template-rows: auto auto !important; }
  .right.folding .pane:not(.folded) { height: 320px; }
}
`
