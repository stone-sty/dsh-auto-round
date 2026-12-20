/**
 * auto-round UI panel, styled after the built-in Schedule (定时任务) task
 * manager page: a 960px centered column with a heading row, status filter
 * chips, a search field, quiet list rows, and an add-task composer that
 * mirrors the schedule detail's instruction box. Interactions go through the
 * plugin's HTTP surface (`/api/auto-round/*`).
 *
 * The module loader gives this file only React, so every control is plain DOM
 * with inline styles built from the same theme tokens the schedule page uses
 * (`--dsw-alias-*`), keeping the panel visually consistent with the host.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-auto-round',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const API_STATE = '/api/auto-round/state';
    const API_TASKS = '/api/auto-round/tasks';
    const API_DELETE = '/api/auto-round/delete-task';
    const API_CONTROL = '/api/auto-round/control';

    // ── theme tokens (same steps as the Schedule page) ─────────────────────

    const css = `
      /* This panel mirrors the Schedule task manager's own shell
         (dsh-client-ui-schedule/src/client/TaskManagerPage.module.css): the
         960px centered column, the heading's 28px top inset, the 0.5px hairline
         scale, the radius ladder (sm 8 / md 12 / lg 16), and the card, notice,
         rule-row and tab treatments stated there. */
      .ar-page {
        display: flex; flex-direction: column; width: 100%; height: 100%;
        min-width: 0; min-height: 0; overflow: hidden;
        color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);
        font-size: 14px; line-height: 1.6;
      }
      .ar-scroll {
        flex: 1; min-height: 0; overflow: auto; scrollbar-gutter: stable;
        --dsh-scrollbar-width: 9px; --dsh-scrollbar-thumb-border: 2px;
      }
      .ar-content {
        max-width: 960px; margin: 0 auto;
        padding: 0 clamp(24px, 4vw, 48px) 48px;
      }
      /* Page title and creation action: the row owns the 28px top inset and
         states 24px below itself, so the filter chips sit one gap down. */
      .ar-heading {
        display: flex; flex-wrap: wrap; align-items: center;
        justify-content: space-between; gap: 16px;
        padding-top: 28px; margin-bottom: 24px;
      }
      .ar-heading h1 {
        flex: 0 1 auto; min-width: 0; max-width: 100%;
        margin: 0; font-size: 20px; line-height: 28px; font-weight: 500;
      }
      /* A project row is a card: the created-task card's surface (card fill,
         0.5px l1 hairline, lg radius) instead of a 1px box with a 14px radius. */
      .ar-projectRow {
        position: relative;
        display: flex; align-items: center; gap: 16px; width: 100%;
        margin: 12px 0; padding: 16px 18px; box-sizing: border-box;
        border: 0.5px solid var(--dsw-alias-border-l1);
        border-radius: var(--dsw-radius-lg, 16px);
        background: var(--dsw-alias-card-fill);
        color: inherit; text-align: left; font: inherit; cursor: pointer;
        transition: background-color 0.15s, border-color 0.15s;
      }
      @media (hover: hover) {
        .ar-projectRow:hover {
          background: var(--dsw-alias-card-fill-hover);
          border-color: var(--dsw-alias-border-l2);
        }
      }
      .ar-project { flex: 1; min-width: 0; text-align: left; background: transparent; border: 0; padding: 0; font: inherit; color: inherit; cursor: pointer; }
      .ar-project::after { content: ""; position: absolute; inset: 0; border-radius: var(--dsw-radius-lg, 16px); }
      .ar-project:focus-visible { outline: none; }
      .ar-project:focus-visible::after {
        box-shadow: inset 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
      }
      /* The row's one filled action takes the primary button's fill/foreground
         pair; the pause beside it is the outlined one. Both sit on the 32px md
         geometry with the button radius, not a hand-mixed red and blue. */
      .ar-projectToggle {
        position: relative; flex: none; display: inline-flex; align-items: center; gap: 6px;
        height: 32px; padding: 0 14px; border-radius: var(--dsw-radius-md, 12px);
        border: 0.5px solid transparent; font: inherit; font-size: 13px; line-height: 20px;
        font-weight: 500; cursor: pointer;
        transition: background-color 0.15s, border-color 0.15s;
      }
      .ar-projectToggle.start {
        background: var(--dsw-alias-button-primary-fill);
        color: var(--dsw-alias-label-primary-foreground);
        border-color: transparent;
      }
      .ar-projectToggle.pause {
        background: transparent; color: var(--dsw-alias-label-primary);
        border-color: var(--dsw-alias-border-l2);
      }
      @media (hover: hover) {
        .ar-projectToggle.start:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }
        .ar-projectToggle.pause:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
      }
      /* A pressed outline control takes the host's active fill; the filled one
         only deepens, so it never flashes light on press. */
      .ar-projectToggle.pause:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }
      .ar-projectToggle.start:active:not(:disabled) { filter: brightness(0.94); }
      .ar-projectToggle:disabled { opacity: 0.4; cursor: progress; }
      @container (max-width: 520px) {
        .ar-projectRow { flex-wrap: wrap; gap: 12px; }
        .ar-projectRow .ar-project { flex-basis: 100%; }
        .ar-projectLink { margin-left: auto; }
      }
      .ar-projectInfo { flex: 1; min-width: 0; display: grid; gap: 6px; }
      .ar-log { padding: 14px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l3); }
      .ar-logTitle { display: flex; align-items: center; gap: 12px; justify-content: space-between; flex-wrap: wrap; }
      .ar-logTitle strong { flex: 1; min-width: 150px; font-weight: 500; overflow-wrap: anywhere; }
      .ar-log .ar-summary { margin: 5px 0; }
      .ar-log summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 13px; }
      .ar-log pre { font: inherit; font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
      /* A disclosure keeps the 13px quiet summary line and gives its body the
         14/22 reading step instead of inheriting the summary's ink. */
      .ar-disclosure { margin: 0 0 16px; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 21px; }
      .ar-disclosure summary { cursor: pointer; color: var(--dsw-alias-label-tertiary); }
      @media (hover: hover) { .ar-disclosure summary:hover { color: var(--dsw-alias-label-secondary); } }
      .ar-disclosure > div { margin-top: 6px; font-size: 14px; line-height: 22px; white-space: pre-wrap; overflow-wrap: anywhere; }
      /* The view switcher is the detail pane's tab strip: a 44px bar over a
         0.5px rule, 36px between tabs, 13/16 labels, and a 2px rounded
         underline in the selected tab's accent. */
      .ar-switch {
        display: flex; flex-wrap: wrap; align-items: stretch; gap: 36px;
        height: 44px; margin: 0 0 20px;
        border-bottom: 0.5px solid var(--dsw-alias-border-l3);
        overflow-x: auto; scrollbar-width: none;
      }
      .ar-switch::-webkit-scrollbar { display: none; }
      .ar-switch button {
        position: relative; flex: none; height: 100%; padding: 0; border: 0;
        background: transparent; color: var(--dsw-alias-label-tertiary);
        font: inherit; font-size: 13px; line-height: 16px; font-weight: 500;
        white-space: nowrap; cursor: pointer;
      }
      .ar-switch button::after {
        content: ""; position: absolute; right: 0; bottom: -1px; left: 0;
        height: 2px; border-radius: 2px; background: transparent;
      }
      @media (hover: hover) { .ar-switch button:hover { color: var(--dsw-alias-label-secondary); } }
      .ar-switch button[aria-pressed=true] { color: var(--dsw-alias-state-business-primary); }
      .ar-switch button[aria-pressed=true]::after { background: var(--dsw-alias-state-business-primary); }
      .ar-labStats { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 12px; margin: 20px 0 24px; }
      .ar-labStats > div {
        display: grid; gap: 4px; padding: 14px 16px;
        border: 0.5px solid var(--dsw-alias-border-l1);
        border-radius: var(--dsw-radius-lg, 16px);
        background: var(--dsw-alias-card-fill);
      }
      .ar-labStats span { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
      .ar-labStats strong { font-size: 24px; line-height: 32px; font-weight: 500; font-variant-numeric: tabular-nums; }
      .ar-verdicts { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr)); gap:12px; align-items:start; margin-top:-12px; }
      .ar-verdicts details { border:1px solid var(--dsw-alias-border-l1); border-radius:14px; background:var(--dsw-alias-card-fill); min-width:0; }
      .ar-verdicts summary { cursor:pointer; padding:14px 16px; font-size:14px; }
      .ar-verdicts summary strong { float:right; font-size:18px; font-variant-numeric:tabular-nums; }
      .ar-verdicts summary::marker { color:var(--accent); }
      .ar-verdicts .ar-log { padding:12px 16px; overflow-wrap:anywhere; }
      .ar-verdicts .ar-logTitle { flex-wrap:wrap; }
      .ar-verdicts .ar-logTitle strong { white-space:normal; }
      .ar-labNote { margin: 22px 0; }
      .ar-labNote h3 { margin: 0 0 6px; font-size: 14px; line-height: 22px; font-weight: 500; }
      .ar-labText { white-space: pre-wrap; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; line-height: 22px; }
      .ar-labNumbers { display: flex; gap: 8px; font-variant-numeric: tabular-nums; flex-wrap: wrap; margin: 10px 0; }
      .ar-labNumbers span {
        padding: 2px 8px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: 8px;
        background: var(--dsw-alias-bg-layer-1); font-size: 13px; line-height: 20px;
      }
      .ar-labEditor { display: flex; flex: 1; min-height: 0; justify-content: center; overflow: auto; }
      .ar-labEditor .ar-create { flex: 0 0 min(740px, 100%); border-left: 0; }
      .ar-projectName { font-size: 15px; line-height: 22px; font-weight: 500; overflow-wrap: anywhere; }
      .ar-project .ar-summary { margin: 0; }
      .ar-project .ar-progressTrack { width: 100%; display: block; margin-top: 2px; }
      .ar-project .ar-progressFill { height: 100%; display: block; }
      .ar-projectLink { color: var(--dsw-alias-label-tertiary); font-size: 13px; line-height: 20px; white-space: nowrap; }
      @media (hover: hover) {
        .ar-projectRow:hover .ar-projectLink { color: var(--dsw-alias-label-secondary); }
      }
      .ar-back { margin: 20px 0 0; }
      .ar-back + .ar-heading { padding-top: 8px; }
      .ar-split { display: flex; min-height: 0; flex: 1; position: relative; container-type: inline-size; }
      .ar-split > .ar-scroll { min-width: 0; }
      .ar-create, .ar-create * { box-sizing: border-box; }
      .ar-create {
        --line: var(--dsw-alias-border-l3);
        --gutter: 24px;
        display: flex; flex-direction: column; flex: 0 0 clamp(390px, 47%, 500px);
        min-width: 0; border-left: 0.5px solid var(--dsw-alias-border-l4);
        background: var(--dsw-alias-bg-base);
      }
      /* The pane's chrome on the detail pane's own 44px bar and 24px gutter,
         both ruled by the 0.5px hairline instead of a 1px box. */
      .ar-createHead, .ar-createFoot {
        display: flex; align-items: center; flex: none; gap: 12px;
      }
      .ar-createHead {
        height: 44px; padding: 0 var(--gutter);
        border-bottom: 0.5px solid var(--line); justify-content: space-between;
      }
      .ar-createHead h2 { margin: 0; font: inherit; font-size: 14px; line-height: 22px; font-weight: 500; }
      .ar-createHead .ar-iconBtn { font-size: 20px; }
      .ar-createFoot { border-top: 0.5px solid var(--line); justify-content: flex-end; padding: 16px var(--gutter); flex-wrap: wrap; }
      .ar-model { display:flex; align-items:center; justify-content:flex-end; min-width:0; gap:6px; flex-wrap:wrap; max-width:100%; }
      .ar-model > * { min-width:0; max-width:100%; }
      .ar-modelReset { border:0; background:none; color:var(--dsw-alias-label-secondary); cursor:pointer; font:inherit; font-size:12px; }
      .ar-modelReset:hover { color:var(--dsw-alias-label-primary); }
      /* Fields ride one 20px grid instead of per-field bottom margins. */
      .ar-createBody {
        flex: 1; min-height: 0; overflow-y: auto; padding: var(--gutter);
        display: grid; gap: 20px; align-content: start;
      }
      .ar-field { display: grid; gap: 8px; font-size: 14px; line-height: 22px; min-width: 0; }
      /* Text controls keep the primitives' Input box: 32px tall, radius-md,
         the l4 hairline, and the layer-1 fill. */
      .ar-create input {
        height: 32px; padding: 0 8px; min-width: 0; width: 100%;
        border: 0.5px solid var(--dsw-alias-border-l4);
        border-radius: var(--dsw-radius-md, 12px);
        background: var(--dsw-alias-bg-layer-1); color: inherit; font: inherit; font-size: 14px;
      }
      .ar-create textarea {
        width: 100%; min-height: 88px; padding: 12px; resize: vertical;
        border: 0.5px solid var(--line); border-radius: var(--dsw-radius-lg, 16px);
        background: var(--dsw-alias-bg-base); color: inherit;
        font: inherit; font-size: 14px; line-height: 24px;
      }
      @media (hover: hover) {
        .ar-create input:hover:not(:disabled),
        .ar-create textarea:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2); }
      }
      /* A text control takes the brand stroke on focus instead of a 2px ring. */
      .ar-create input:focus, .ar-create textarea:focus {
        outline: none; border-color: var(--dsw-alias-state-business-primary);
      }
      .ar-create select:focus-visible {
        outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
        outline-offset: 1px;
      }
      /* The settings group is the rule-rows box: one 0.5px l3 box at lg radius,
         12px sides, 48px rows, hairline between rows only. */
      .ar-settings {
        border: 0.5px solid var(--line); border-radius: var(--dsw-radius-lg, 16px);
        padding: 0 12px;
      }
      .ar-setting {
        display: flex; align-items: center; justify-content: space-between;
        gap: 12px; min-height: 48px; font-size: 14px;
      }
      .ar-setting + .ar-setting { border-top: 0.5px solid var(--line); }
      .ar-setting > span { min-width: 0; color: var(--dsw-alias-label-secondary); text-align: right; overflow-wrap: anywhere; }
      /* The value face is the row's own 32px pill: transparent at rest, filled
         while hovered or open, right-aligned, never a drawn field. */
      .ar-setValue {
        display: inline-flex; align-items: center; gap: 6px;
        max-width: 65%; min-width: 0; height: 32px; padding: 0 8px;
        margin-right: -8px; border: 0; border-radius: 18px; background: transparent;
        color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px;
        cursor: pointer; transition: background 0.15s;
      }
      .ar-setValueLabel { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ar-setValue svg { flex: none; color: var(--dsw-alias-label-tertiary); }
      @media (hover: hover) {
        .ar-setValue:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
      }
      .ar-setValue[aria-expanded=true] { background: var(--dsw-alias-interactive-bg-hover); }
      .ar-setValue:disabled { color: var(--dsw-alias-label-tertiary); cursor: default; }
      /* The choices open on the host's menu material: the translucent menu fill
         with its 40px backdrop blur, the prominent elevation drawn with the l1
         stroke, 4px of padding around 8px-radius rows. */
      .ar-menu {
        position: fixed; z-index: 40; box-sizing: border-box;
        --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
        display: flex; flex-direction: column; padding: 4px; overflow: auto;
        overscroll-behavior: contain;
        border-radius: var(--dsw-radius-lg, 16px);
        background: var(--dsw-specific-menu, var(--dsw-alias-bg-base));
        -webkit-backdrop-filter: var(--dsw-menu-backdrop-filter, none);
        backdrop-filter: var(--dsw-menu-backdrop-filter, none);
        box-shadow: var(--dsw-elevation-prominent);
        --dsh-scrollbar-width: 9px; --dsh-scrollbar-thumb-border: 2px;
        animation: ar-menu-in 0.12s ease-out;
      }
      @keyframes ar-menu-in { from { opacity: 0; transform: translateY(-4px); } }
      .ar-menuRow {
        position: relative; flex: none;
        display: flex; flex-direction: column; align-items: flex-start;
        gap: 2px; width: 100%; min-height: 34px; padding: 6px 28px 6px 10px;
        border: 0; border-radius: 8px; background: transparent; color: inherit;
        font: inherit; font-size: 13px; line-height: 20px; text-align: left; cursor: pointer;
      }
      @media (hover: hover) {
        .ar-menuRow:hover { background: var(--dsw-alias-interactive-bg-hover); }
      }
      .ar-menuRow:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: -2px; }
      .ar-menuRow[aria-selected=true] { background: var(--dsw-alias-interactive-bg-hover); }
      .ar-menuLabel { width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ar-menuHint {
        width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px;
      }
      .ar-menuCheck {
        position: absolute; top: 50%; right: 10px; translate: 0 -50%;
        color: var(--dsw-alias-state-business-primary); font-size: 12px;
      }
      .ar-createFoot .ar-error { flex: 1; overflow-wrap: anywhere; }
      .ar-create .ar-cancel { background: transparent; color: inherit; }
      /* A narrow split puts this column over the list as a sheet, on the host's
         own floating-layer recipe: the mask, then the prominent elevation. The
         mask is the sheet's own pseudo-element reaching left over the list, so
         it stacks under the sheet without adding a node. */
      @container (max-width: 760px) {
        .ar-create {
          position: absolute; inset: 0 0 0 auto; z-index: 2; width: min(440px, 100%);
          border-left: 0.5px solid var(--line);
          box-shadow: var(--dsw-elevation-prominent);
          animation: ar-sheet-in 0.18s ease-out;
        }
        .ar-create::before {
          content: ""; position: absolute; top: 0; bottom: 0; right: 100%; width: 100vw;
          z-index: -1; background: var(--dsw-alias-bg-mask-1);
        }
      }
      /* Motion only slides the sheet in: it never fades, so the panel is opaque
         from its first frame. */
      @keyframes ar-sheet-in { from { transform: translateX(12px); } }
      .ar-headingActions { display: flex; flex: none; align-items: center; gap: 16px; white-space: nowrap; }
      /* The page-level action keeps the 32px header geometry; the capsule's own
         steps stay for the inline ones. */
      .ar-headingActions .ar-pill {
        height: 32px; padding: 0 14px; border-radius: var(--dsw-radius-md, 12px);
        font-size: 13px; line-height: 20px;
      }
      /* The quiet capsule is the primitives' sm outline button: 28px, radius-sm,
         12/18 label, and the inset 0.5px stroke. */
      .ar-pill {
        display: inline-flex; align-items: center; gap: 6px; box-sizing: border-box;
        height: 28px; padding: 0 10px; border-radius: var(--dsw-radius-sm, 8px);
        border: 0.5px solid transparent;
        box-shadow: inset 0 0 0 0.5px var(--dsh-button-outline-color, var(--dsw-alias-border-l3));
        background: transparent; color: var(--dsw-alias-label-secondary);
        font: inherit; font-size: 12px; line-height: 18px; cursor: pointer;
        transition: background 0.15s, color 0.15s;
      }
      @media (hover: hover) {
        .ar-pill:hover:not(:disabled) {
          background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary);
        }
      }
      .ar-pill:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }
      .ar-pillDanger { color: var(--dsw-alias-state-error-primary); --dsh-button-outline-color: var(--dsw-alias-state-error-primary); }
      .ar-pill:disabled { opacity: 0.4; cursor: not-allowed; }
      .ar-summary {
        color: var(--dsw-alias-label-tertiary); font-size: 13px; line-height: 21px;
        margin-bottom: 14px; overflow-wrap: anywhere;
      }
      .ar-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-bottom: 14px; }
      .ar-tab {
        display: inline-flex; flex: none; align-items: center; height: 28px;
        padding: 0 10px; border: 0; border-radius: 14px; background: transparent;
        color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 14px;
        line-height: 22px; white-space: nowrap; cursor: pointer;
      }
      @media (hover: hover) { .ar-tab:hover { background: var(--dsw-alias-interactive-bg-hover); } }
      .ar-tabActive { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      .ar-tabCount { margin-left: 4px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-caption); font-variant-numeric: tabular-nums; }
      .ar-searchRow { display: flex; align-items: center; gap: 8px; margin-bottom: 16px; }
      .ar-searchField {
        box-sizing: border-box; display: flex; flex: 1; min-width: 0; align-items: center;
        height: 36px; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l3);
        border-radius: 12px; color: var(--dsw-alias-label-tertiary); transition: border-color 0.15s;
      }
      @media (hover: hover) { .ar-searchField:hover { border-color: var(--dsw-alias-border-l2); } }
      .ar-searchField:focus-within { border-color: var(--dsw-alias-state-business-primary); }
      .ar-searchField input {
        flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: none;
        background: transparent; color: var(--dsw-alias-label-primary);
        font: inherit; font-size: 14px;
      }
      .ar-searchField input::placeholder { color: var(--dsw-alias-label-caption); }
      .ar-searchClear {
        flex: none; width: 28px; height: 28px; margin-right: -6px; padding: 0;
        border: 0; border-radius: 8px; background: transparent; cursor: pointer;
        color: var(--dsw-alias-label-tertiary); font-size: 14px; line-height: 1;
      }
      @media (hover: hover) { .ar-searchClear:hover { background: var(--dsw-alias-interactive-bg-hover); } }
      .ar-list { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
      .ar-row {
        display: flex; align-items: flex-start; gap: 12px; width: 100%;
        padding: 8px; border: 0; border-radius: 12px; background: transparent;
        text-align: left; white-space: normal; cursor: pointer; font: inherit;
        color: inherit; transition: background 0.15s;
      }
      @media (hover: hover) { .ar-row:hover { background: var(--dsw-alias-interactive-bg-hover); } }
      .ar-rowSelected { background: var(--dsw-alias-interactive-bg-hover); }
      .ar-rowMain {
        display: flex; gap: 12px; flex: 1; min-width: 0; padding: 0;
        background: transparent; color: inherit; font: inherit; border: 0; text-align: left; cursor: pointer;
      }
      .ar-rowGlyph {
        flex: none; width: 16px; height: 20px; margin-top: 2px;
        color: var(--dsw-alias-label-tertiary);
      }
      .ar-rowContent { display: flex; flex: 1; flex-direction: column; min-width: 0; }
      .ar-rowTitle {
        overflow: hidden; font-weight: 500; line-height: 23px;
        text-overflow: ellipsis; white-space: nowrap;
      }
      .ar-rowSummary {
        display: block; margin-top: 2px; color: var(--dsw-alias-label-tertiary);
        font-size: 13px; line-height: 21px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
      }
      .ar-meta + .ar-meta::before { content: ' · '; padding: 0 2px; }
      .ar-rowDone .ar-rowTitle { color: var(--dsw-alias-label-tertiary); }
      .ar-rowDone .ar-rowSummary { color: var(--dsw-alias-label-caption); }
      .ar-rowRunning .ar-rowTitle { color: var(--dsw-alias-state-business-primary); }
      .ar-rowActions { flex: none; display: flex; align-items: center; gap: 8px; align-self: center; }
      /* Row controls are the sm step (28px, radius-sm, 12/18) so they never
         out-weigh the 23px title line they sit beside. */
      .ar-rowActions .ar-btn, .ar-logTitle .ar-btn {
        height: 28px; padding: 0 10px; border-radius: var(--dsw-radius-sm, 8px);
        font-size: 12px; line-height: 18px; white-space: nowrap;
      }
      @media (max-width: 760px) {
        .ar-row { flex-wrap: wrap; }
        .ar-rowMain { flex-basis: 100%; }
        .ar-rowActions { margin-left: 28px; }
      }
      .ar-iconBtn {
        width: 28px; height: 28px; padding: 0; border: 0; border-radius: 8px;
        background: transparent; color: var(--dsw-alias-label-tertiary);
        cursor: pointer; font-size: 13px; line-height: 1;
      }
      @media (hover: hover) { .ar-iconBtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); } }
      .ar-iconBtn:disabled { opacity: 0.4; cursor: not-allowed; }
      .ar-iconBtnDanger:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); }
      .ar-empty {
        display: flex; align-items: center; flex-direction: column;
        padding: 48px 20px; text-align: center;
        color: var(--dsw-alias-label-tertiary); font-size: 14px;
      }
      .ar-empty h2 { margin: 0 0 8px; font-size: 14px; line-height: 1.6; font-weight: 400; }
      .ar-composer { margin-top: 20px; }
      .ar-composerLabel {
        display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
        margin: 0 0 8px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary);
      }
      .ar-instruction {
        box-sizing: border-box; display: block; width: 100%; max-width: 100%;
        min-height: 112px; max-height: 160px; field-sizing: content;
        margin: 0; padding: 12px; border: 0.5px solid var(--dsw-alias-border-l3);
        border-radius: var(--dsw-radius-lg, 16px); outline: 0; background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px;
        line-height: 24px; resize: none; transition: border-color 0.15s;
        --dsh-scrollbar-width: 9px; --dsh-scrollbar-thumb-border: 2px; --dsh-scrollbar-track-margin: 12px;
      }
      @media (hover: hover) { .ar-instruction:hover { border-color: var(--dsw-alias-border-l2); } }
      .ar-instruction:focus { border-color: var(--dsw-alias-state-business-primary); }
      .ar-composerFooter {
        display: flex; flex-wrap: wrap; align-items: center;
        justify-content: flex-end; gap: 8px; margin-top: 12px;
      }
      .ar-composerHint { flex: 1; min-width: 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; }
      /* The primitives' button family: the md step keeps radius-md and 14px
         sides, the primary pair is the fill/foreground token pair, and the
         outline variant carries its stroke as an inset hairline. */
      .ar-btn {
        display: inline-flex; align-items: center; justify-content: center; gap: 6px;
        box-sizing: border-box; height: 32px; padding: 0 14px;
        border-radius: var(--dsw-radius-md, 12px); border: 0.5px solid transparent;
        font: inherit; font-size: 13px; line-height: 20px; font-weight: 500; cursor: pointer;
        transition: background-color 0.15s, color 0.15s, border-color 0.15s;
      }
      .ar-btnPrimary {
        background: var(--dsw-alias-button-primary-fill);
        color: var(--dsw-alias-label-primary-foreground);
      }
      @media (hover: hover) { .ar-btnPrimary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); } }
      .ar-btnOutline {
        background: transparent; color: var(--dsw-alias-label-primary);
        box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3);
      }
      @media (hover: hover) { .ar-btnOutline:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); } }
      .ar-btnOutline:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }
      .ar-btnPrimary:active:not(:disabled) { filter: brightness(0.94); }
      .ar-btn:disabled { opacity: 0.4; cursor: not-allowed; }
      .ar-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 20px; }
      .ar-notice {
        display: flex; align-items: flex-start; flex-wrap: wrap; gap: 9px;
        margin: 0 0 20px; padding: 12px 14px; border-radius: 10px;
        background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-1));
        overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 20px;
      }
      .ar-notice p { flex: 1; margin: 0; }
      .ar-noticeInline { margin: 12px 0 0; }
      .ar-createBody .ar-summary { margin: 0; }
      .ar-progress {
        display: flex; align-items: center; gap: 10px; margin-bottom: 16px;
      }
      .ar-progressTrack {
        flex: 1; height: 4px; border-radius: 2px; overflow: hidden;
        background: var(--dsw-alias-interactive-bg-hover);
      }
      .ar-progressFill {
        height: 100%; border-radius: 2px;
        background: var(--dsw-alias-state-business-primary);
        transition: width 0.3s ease;
      }
      .ar-progressText { flex: none; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
      .ar-page :focus-visible {
        outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
        outline-offset: 2px;
      }
      .ar-instruction:focus-visible { outline: none; }
      @media (prefers-reduced-motion: reduce) {
        .ar-page *, .ar-page *::before, .ar-page *::after { transition: none; animation: none; }
      }
      /* Research workspace. Adapt to the host pane, including split view. */
      .ar-page {
        --ink:light-dark(#0f1115,#f5f7fa); --paper:light-dark(#fff,#16181c);
        --line:light-dark(#e0e0e0,#383c42); --soft:light-dark(#f2f3f4,#2b2f35);
        --surface:light-dark(#f5f7fa,#22262d); --muted:light-dark(#61666b,#b9bec6);
        --subtle:light-dark(#81858c,#a3abb6); --brand:light-dark(#4176e6,#85a7ed);
        --accent-text:color-mix(in srgb,var(--brand) 82%,var(--ink));
        --chart-neutral:light-dark(#cad2db,#535e70);
        --dsw-alias-state-business-primary:var(--brand);
        --dsw-alias-label-primary:var(--ink); --dsw-alias-label-secondary:var(--muted);
        --dsw-alias-label-tertiary:var(--subtle); --dsw-alias-bg-base:var(--paper);
        --dsw-alias-interactive-bg-hover:var(--soft); --dsw-alias-border-l1:var(--line);
        --dsw-alias-button-primary-fill:var(--ink); --dsw-alias-label-primary-foreground:var(--paper);
        --dsw-alias-button-primary-hover:color-mix(in srgb,var(--ink) 86%,var(--paper));
        background:var(--paper); color:var(--ink); font-family:inherit;
      }
      .ar-page .ar-btnPrimary,.rw-home .ar-projectToggle.start {background:var(--ink);color:var(--paper);border-color:transparent}
      .ar-page .ar-btnPrimary:hover:not(:disabled),.rw-home .ar-projectToggle.start:hover:not(:disabled) {background:var(--dsw-alias-button-primary-hover)}
      .ar-page .ar-summary {color:var(--muted)}
      .ar-page .ar-projectRow,.ar-page .ar-settings {border:1px solid var(--line);border-radius:14px}
      .ar-page .ar-create {--line:light-dark(#e0e0e0,#383c42);--gutter:20px;container-type:inline-size}
      .ar-labEditor .ar-create {position:relative;inset:auto;width:auto;animation:none;box-shadow:none}
      .ar-labEditor .ar-create::before {display:none}
      .ar-create .ar-createHead {height:54px}
      .ar-create .ar-createHead h2 {font-size:17px;font-weight:600}
      .ar-create .ar-createBody {gap:15px;padding-block:18px;grid-template-columns:minmax(0,1fr)}
      .ar-create .ar-field {gap:6px;font-size:13px;font-weight:550}
      .ar-create .ar-field :is(input,textarea) {border:1px solid var(--line);border-radius:9px;padding:9px 11px;background:var(--paper);line-height:1.6;font-size:13px;font-weight:400}
      .ar-create .ar-field input {height:38px}
      .ar-create .ar-field textarea {min-height:66px}
      .ar-create .ar-field :is(input,textarea):focus {outline:none;border-color:var(--brand);box-shadow:0 0 0 3px color-mix(in srgb,var(--brand) 10%,transparent)}
      .ar-create .ar-settings {border-radius:10px;padding:0 14px}
      .ar-create .ar-setting {min-height:40px;font-size:13px}
      .ar-create .ar-groupTitle {margin:3px 0 7px;font-size:13px;font-weight:550}
      .ar-create .ar-model {padding-block:8px;gap:8px 15px;justify-content:space-between}
      .ar-create .ar-modelInfo {display:grid;gap:2px}
      .ar-create .ar-modelInfo small {font-size:12px;color:var(--muted)}
      .ar-create .ar-modelReset {font-size:12px;padding:0;color:var(--accent-text);text-align:left}
      .ar-create .ar-modelReset:hover {text-decoration:underline}
      .ar-create .ar-rules {border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
      .ar-rules summary {padding:11px 0;cursor:pointer}
      .ar-create .ar-prompts {border:1px solid var(--line);border-radius:10px;padding:0 12px}
      .ar-prompts summary {padding:12px 0;cursor:pointer;font-weight:550;font-size:13px}
      .ar-prompts .ar-field {margin:12px 0}
      .ar-prompts small {color:var(--muted);font-weight:400;line-height:1.65}
      .ar-prompts pre {white-space:pre-wrap;overflow-wrap:anywhere;background:var(--surface);padding:12px;font:inherit;font-size:13px}
      .ar-create textarea:read-only {background:var(--surface)}
      .ar-rules p,.ar-create .ar-createBody .ar-summary {font-size:12px;color:var(--muted);margin:0;line-height:1.7}
      .ar-create .ar-createFoot {gap:8px;padding-block:12px}
      .ar-create .ar-createFoot .ar-btn {height:34px;padding:0 16px;font-size:13px;border-radius:8px}
      .ar-create .ar-createFoot .ar-cancel {border:1px solid var(--line)}
      .ar-create .ar-createFoot .ar-cancel:hover {background:var(--surface)}
      @container(max-width:480px){
        .ar-create .ar-model {display:grid;grid-template-columns:minmax(0,1fr);justify-items:start}
        .ar-create .ar-setting:not(.ar-model) {gap:8px;flex-wrap:wrap}
      }
      .ar-page .ar-projectRow:hover {border-color:var(--brand)}
      .rw {container-type:inline-size; background:var(--paper); font-size:13px; font-variant-numeric:tabular-nums}
      .rw * {box-sizing:border-box}
      .rw .ar-content {max-width:1280px;padding:18px clamp(14px,3.2cqw,42px) 40px}
      .rw button,.rw input,.rw select {font:inherit}
      .rw button,.rw summary {cursor:pointer}
      .rw button:disabled {cursor:default;opacity:.55}
      .rw :focus-visible {outline:2px solid var(--brand);outline-offset:2px}
      .rw h1,.rw h2,.rw h3,.rw p {margin:0;overflow-wrap:anywhere}
      .rw h1 {font-size:23px;letter-spacing:-.5px;font-weight:650}
      .rw h2,.rw h3 {font-size:15px;font-weight:600}
      .rw small,.rw .ar-meta {color:var(--muted);font-size:12px}
      .rw-top,.rw-row,.rw-line {display:flex;align-items:center;gap:10px;flex-wrap:wrap}
      .rw-row,.rw-top {justify-content:space-between}
      .rw-top {margin:10px 0 16px}
      .rw .ar-btn {height:auto;padding:7px 13px;border-radius:8px;font-size:13px;line-height:1.45}
      .rw .ar-btnOutline {background:var(--paper);border:1px solid var(--line);color:inherit}
      .rw .ar-btnOutline:hover {border-color:var(--brand)}
      .rw .ar-switch {height:44px;gap:25px;flex-wrap:nowrap;border-color:var(--line);margin:6px 0 18px}
      .rw .ar-switch button {color:var(--muted);font-weight:500}
      .rw .ar-switch button[aria-pressed=true] {color:var(--ink)}
      .rw-link {color:var(--accent-text)}
      .rw-tabs button:hover {background:var(--surface)}
      .rw input::placeholder {color:var(--subtle);opacity:1}
      .rw .ar-switch button[aria-pressed=true]::after {background:var(--brand);bottom:0}
      .rw-link {background:none;padding:0;border:0;text-align:left}
      .rw-link:hover {text-decoration:underline}
      .rw .ar-notice {display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:11px 15px;border-radius:10px;margin:8px 0;background:var(--surface);overflow-wrap:anywhere}
      .rw .rw-alert {background:var(--surface);border:1px solid var(--line)}
      .rw-alert>div:first-child {flex:1;min-width:min(215px,100%)}
      .rw-grid {display:grid;grid-template-columns:minmax(0,1.85fr) minmax(265px,1fr);gap:16px;margin:16px 0}
      .rw-card,.rw-stats,.rw .ar-labNote,.rw .ar-log {background:var(--paper);border-radius:14px;border:1px solid var(--line);padding:18px;min-width:0;box-shadow:0 2px 5px #0f111503}
      .rw .ar-log,.rw .ar-labNote {margin:10px 0;overflow-wrap:anywhere}
      .rw-stats {display:grid;grid-template-columns:repeat(5,minmax(0,1fr));padding:16px 0;gap:0}
      .rw-stats button {border:0;background:none;color:inherit;text-align:left;padding:0 18px;border-right:1px solid var(--line);min-width:0}
      .rw-stats button:last-child {border:0}
      .rw-stats button:hover small {color:var(--brand)}
      .rw-stats b {display:block;font-weight:600;font-size:25px;line-height:1.35}
      .rw .good {--tone:var(--accent-text)} .rw .bad {--tone:var(--muted)} .rw .pending {--tone:var(--ink)}
      .rw .rw-stats b {color:var(--tone,inherit)}
      .rw-pill {display:inline-flex;align-items:center;gap:6px;border-radius:6px;padding:3px 8px;background:color-mix(in srgb,var(--tone,var(--muted)) 10%,transparent);color:var(--tone,var(--muted));font-size:12px;white-space:nowrap}
      .rw-pill:before {content:"";width:6px;height:6px;background:currentColor;border-radius:50%}
      .rw-hero {background:var(--surface);display:flex;flex-direction:column;gap:18px}
      .rw-result {display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 12px;font-variant-numeric:tabular-nums}
      .rw-result span {font-size:13px;color:var(--accent-text)}
      .rw-result small {flex-basis:100%}
      .rw-details {display:grid;gap:13px;border-top:1px solid var(--line);padding-top:16px}
      .rw-details .rw-row {align-items:baseline;font-size:13px;overflow-wrap:anywhere}
      .rw-details .rw-row>:last-child {margin-left:auto;text-align:right}
      .rw-hero footer {margin-top:auto;border-top:1px solid var(--line);padding-top:12px}
      .rw-score {font-size:34px;letter-spacing:-1px;display:block;line-height:1.35;font-weight:600}
      .rw-scrollChart {overflow-x:auto;margin:10px 0}
      .rw-chart {width:100%;display:block;max-height:280px}
      .rw-chart text.rw-value {font-size:9px;font-weight:600;fill:var(--ink);font-variant-numeric:tabular-nums}
      .rw .rw-table tbody tr:has(button) {cursor:pointer}
      .rw .rw-alert>div:first-child {overflow-wrap:anywhere}
      .rw .rw-table tr:focus-within {background:var(--soft)}
      .rw .rw-card>small {display:block;margin-top:7px}
      .rw .rw-stats,.rw .rw-card {box-shadow:0 2px 6px #0f111504}
      .rw .ar-verdicts .ar-log .ar-logTitle strong {min-width:0;flex-basis:100%}
      .rw .ar-verdicts .ar-log .ar-summary {display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
      @container(max-width:510px){
        .rw .rw-alert>div:first-child {flex-basis:100%}
        .rw .rw-alert {gap:7px}
        .rw .rw-alert .ar-btn {padding:5px 7px;font-size:12px}
        .rw .rw-top .ar-btn {padding:6px 9px}
        .rw .rw-stats b {font-size:21px}
      }
      .rw-chart text {font-size:11px;fill:var(--muted)}
      .rw-chart [role=button] {cursor:pointer}
      .rw-chart [role=button]:hover circle {stroke:var(--brand);stroke-width:3}
      .rw-tabs {padding:3px;border-radius:8px;background:transparent;display:flex;flex-wrap:wrap;gap:3px}
      .rw-tabs button {color:var(--muted);background:transparent;border:none;padding:4px 10px;border-radius:6px;font-size:12px}
      .rw-tabs button[aria-pressed=true] {color:var(--ink);background:var(--soft)}
      .rw-table {overflow:auto;margin-top:10px}
      .rw table {border-collapse:collapse;width:100%;text-align:left;font-size:13px}
      .rw th,.rw td {white-space:nowrap;padding:11px 8px;border-bottom:1px solid var(--line);font-weight:400}
      .rw th {font-size:12px;color:var(--muted);background:var(--soft)}
      .rw tr:last-child td {border:none}
      .rw tbody tr:hover {background:var(--soft)}
      .rw-table button {border:none;background:none;padding:0;color:inherit;text-align:left;display:block;width:100%}
      .rw-table button span {display:block;max-width:clamp(135px,22cqw,360px);text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
      .rw-table button:hover,.rw-tile:hover {color:var(--brand)}
      .rw-ring {width:126px;aspect-ratio:1;display:grid;place-items:center;border-radius:50%;margin:18px auto}
      .rw-ring div {display:grid;place-content:center;width:104px;aspect-ratio:1;text-align:center;background:var(--paper);border-radius:50%}
      .rw-ring b {font-size:22px}
      .rw .ar-verdicts {display:block;margin:0}
      .rw .ar-verdicts>details {margin:3px 0;background:none;border:none}
      .rw .ar-verdicts summary {padding:6px 0;font-size:13px}
      .rw .ar-verdicts summary strong {font-size:14px}
      .rw .ar-verdicts .ar-log {padding:10px;font-size:12px}
      .rw-board {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr));gap:12px;align-items:start}
      .rw-col {min-width:0;background:var(--soft);padding:12px;border-radius:14px}
      .rw-tile {display:block;width:100%;text-align:left;color:inherit;background:var(--paper);padding:12px;border:1px solid var(--line);border-radius:10px;margin:9px 0;overflow-wrap:anywhere}
      .rw-tile:hover {border-color:var(--brand)}
      .rw input,.rw select {background:var(--paper);color:inherit;border:1px solid var(--line);padding:8px 12px;border-radius:8px;min-width:0;max-width:100%}
      .rw-search {margin:10px 0 16px}
      .rw-search input {flex:1;min-width:min(180px,100%)}
      .rw-memory article {border-top:1px solid var(--line);padding:15px 0;display:grid;gap:7px;overflow-wrap:anywhere}
      .rw-memory article p {display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;color:var(--muted)}
      .rw-memory article>.rw-link {font-size:15px;font-weight:600;color:var(--ink)}
      .rw-memory mark {border-radius:3px;background:color-mix(in srgb,var(--brand) 12%,transparent);color:var(--accent-text)}
      .rw-memory .rw-kind {font-size:12px;background:var(--surface);color:var(--muted);padding:2px 7px;border-radius:5px}
      .rw-memory .rw-kind.finding,.rw-memory .rw-kind.experiment {background:var(--soft);color:var(--accent-text)}
      .rw-memory article>.rw-line .rw-link {font-size:12px}
      .rw-memory .rw-summary {padding:12px 0}
      .rw-memory .rw-tabs {padding-left:0}
      .rw-tools-nav {margin:0 0 14px}
      .rw-tools-nav .rw-tabs {gap:6px;padding:0}
      .rw-tools-nav .rw-tabs button[aria-pressed=true] {color:var(--accent-text);background:var(--soft)}
      .rw-map select {max-width:100%;padding:7px}
      .rw-map-scroll {overflow-x:auto;margin:18px 0}
      .rw-map-inner {min-width:680px}
      .rw-network {position:relative;height:330px;margin:8px 0 16px;border-radius:12px;background:radial-gradient(var(--line) .7px,transparent .8px) 0 0/16px 16px,var(--surface)}
      .rw-network svg {width:100%;height:100%;position:absolute;inset:0}
      .rw .rw-vertex {width:27%;position:absolute;transform:translateY(-50%);padding:10px 13px;background:var(--paper);border:1px solid var(--line);border-radius:11px;text-align:left;color:var(--ink);box-shadow:0 2px 6px #0f111509}
      .rw-vertex span,.rw-vertex strong {display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .rw-vertex span {font-size:12px;color:var(--muted);margin-bottom:4px}
      .rw .rw-vertex.current {width:26%;padding:17px;background:var(--brand);color:white;border-color:transparent}
      .rw .rw-vertex.current span {color:inherit}
      .rw-vertex.current strong {font-size:16px;white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3}
      .rw .rw-vertex:hover {border-color:var(--brand);box-shadow:0 3px 12px #4176e62a}
      .rw-evidence,.rw-audit {padding:12px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
      .rw-evidence {display:flex;align-items:baseline;gap:14px}
      .rw-evidence small {flex-shrink:0}
      .rw-evidence strong {flex:1}
      .rw-audit summary {display:flex;align-items:center;gap:12px}
      .rw-audit summary strong {flex:1}
      .rw-audit summary::after {content:'＋';color:var(--muted)}
      .rw-audit[open] summary::after {content:'−'}
      .rw-audit p,.rw-audits .rw-summary {padding:10px 0}
      .rw-flag {padding:4px 8px;border-radius:6px;color:var(--muted);background:var(--surface);font-size:12px}
      .rw-flag.match {background:var(--soft);color:var(--accent-text)}
      .rw-flag.attention {background:#ed9f1b20;color:light-dark(#965500,#ffc25e)}
      .rw-flag.conflict {background:#e5474720;color:light-dark(#b42121,#ffabab)}
      .rw-drawer {position:fixed;margin:0 0 0 auto;inset:0;width:min(580px,100%);height:100%;max-height:100%;max-width:100%;background:var(--paper);color:var(--ink);border:0;padding:0;box-shadow:-10px 0 40px #0f111518;overflow:auto}
      .rw-drawer::backdrop {background:#0f111550}
      .rw-drawer header {position:sticky;top:0;background:var(--paper);padding:16px 22px;border-bottom:1px solid var(--line);z-index:1}
      .rw-body {padding:20px 22px;overflow-wrap:anywhere}
      .rw-body h2 {font-size:18px;margin-bottom:12px}
      .rw-body h3 {margin:20px 0 8px}
      .rw-body code,.rw code {font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--soft)}
      .rw-body td {white-space:normal;overflow-wrap:anywhere}
      .rw-body td:last-child {text-align:right}
      .rw-doc {line-height:1.8;overflow-wrap:anywhere}
      .rw-doc p {margin:7px 0;white-space:pre-wrap}
      .rw-doc summary {padding:13px 0;font-weight:550}
      .rw-doc details {border-bottom:1px solid var(--line)}
      .rw-doc table :is(th,td) {white-space:normal;min-width:95px}
      .rw-branch {border-left:2px solid var(--line);margin-left:12px;padding-left:16px}
      .rw-copy {white-space:pre-wrap;line-height:1.9;padding:16px 0}
      .rw-home .rw-top {margin:8px 0 22px}
      .rw-home .rw-tools {margin-bottom:18px;gap:12px}
      .rw-home .rw-tools input {width:clamp(210px,26cqw,320px)}
      .rw-home .rw-tabs {padding:4px}
      .rw-home .rw-tabs button {font-size:13px;padding:6px 12px}
      .rw-home .ar-projectRow {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px 24px;padding:20px 22px;background:var(--paper);box-shadow:0 2px 6px #0f111504}
      .rw-home .ar-projectRow:focus-within {border-color:var(--brand)}
      .rw-home .ar-projectInfo {gap:9px}
      .rw-home .ar-projectName {font-size:17px;font-weight:600}
      .rw-home .ar-projectToggle {border-radius:8px;padding:0 12px;height:32px}
      .rw-home .ar-projectToggle.pause {border-color:var(--line)}
      .rw-home .rw-homeActions {position:relative;justify-content:flex-end}
      .rw-home .rw-numbers {display:flex;gap:24px;flex-wrap:wrap}
      .rw-home .rw-numbers b {font-size:18px;font-weight:600;margin-right:6px}
      .rw-home .rw-recent {color:var(--muted);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      .rw-home .rw-warning {grid-column:1/-1;display:flex;align-items:baseline;gap:10px;border-radius:8px;padding:9px 12px;overflow-wrap:anywhere;background:var(--surface);border:1px solid var(--line)}
      .rw-home .rw-warning strong {color:var(--ink);flex:none;font-weight:600}
      @container(max-width:780px){
        .rw-home .rw-tools input {width:100%}
        .rw-home .rw-tabs {width:100%}
        .rw-home .rw-tabs button {flex:1;white-space:nowrap;padding:5px 6px}
      }
      @container(max-width:620px){
        .rw-home .ar-projectRow {grid-template-columns:minmax(0,1fr);gap:12px;padding:15px}
        .rw-home .rw-homeActions {justify-content:space-between;grid-row:3}
        .rw-home .rw-numbers {justify-content:space-between;gap:6px}
        .rw-home .rw-numbers b {display:block}
        .rw-home .rw-warning {display:block}
        .rw-home .rw-warning strong {display:block}
        .rw-home .rw-recent {white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
      }
      .rw .rw-config {padding:14px 18px 6px}
      .rw-config dl {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 32px;margin:14px 0 16px}
      .rw-config dl>div {display:grid;grid-template-columns:7.5em 1fr;gap:8px}
      .rw-config dt {color:var(--muted)}
      .rw-config dd {margin:0;overflow-wrap:anywhere;font-weight:500}
      .rw-config details {border-top:1px solid var(--line)}
      .rw-config summary {padding:9px 0}
      .rw-config summary:hover,.rw-config summary::marker {color:var(--brand)}
      .rw-config .ar-labText {padding:0 0 12px;white-space:pre-wrap;overflow-wrap:anywhere}
      @container(max-width:680px){.rw-config dl {grid-template-columns:1fr}.rw .rw-config {padding:12px 14px 4px}}
      @container(max-width:800px){.rw-grid{grid-template-columns:minmax(0,1fr)}.rw .ar-switch{gap:18px}.rw-stats button{padding:0 10px}.rw-card{padding:14px}.rw-table button span{max-width:38cqw}}
      @container(max-width:510px){.rw-stats{grid-template-columns:repeat(3,1fr);row-gap:12px}.rw-stats button:nth-child(3){border:none}.rw-stats b{font-size:21px}.rw .ar-content{padding:12px}.rw h1{font-size:19px}.rw-grid{gap:12px}.rw .rw-table button span{max-width:130px}.rw .ar-switch{height:auto;gap:0 16px;flex-wrap:wrap}.rw .ar-switch button{height:38px}.rw-card{padding:12px}}


      /* task display profile: dimension cards, metric rows, model design flow */
      .rw-dims {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(215px,100%),1fr));gap:12px;margin:16px 0}
      .rw-dim {background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:16px;min-width:0;display:grid;gap:10px;align-content:start;box-shadow:0 2px 6px #0f111504}
      .rw-dim>h3 {margin:0;font-size:14px;font-weight:600}
      .rw-dim>small {display:block;color:var(--muted);font-size:12px;line-height:1.55;margin:0}
      .rw-metric {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;align-items:baseline;text-align:left;color:inherit;background:none;border:0;border-top:1px solid var(--line);padding:9px 0 0;margin:0;width:100%;min-width:0}
      .rw-metric:first-of-type {border-top:0;padding-top:2px}
      .rw-metric:hover .rw-metricLabel {color:var(--accent-text)}
      .rw-metric .rw-metricLabel {grid-column:1/-1;font-size:12px;color:var(--muted);overflow-wrap:anywhere}
      .rw-metric b {font-size:20px;font-weight:600;line-height:1.3;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
      .rw-metric>span:last-child {font-size:12px;color:var(--muted);white-space:nowrap;font-style:normal}
      .rw-delta {font-style:normal}
      .rw-delta.good {color:var(--accent-text)}
      .rw-delta.bad {color:var(--muted)}
      .rw-design {display:grid;gap:12px;align-content:start}
      .rw-design .rw-summary {margin:0}
      .rw-stages {display:grid;gap:11px;margin:2px 0}
      .rw-stage {display:grid;grid-template-columns:24px minmax(0,1fr);gap:10px;align-items:start}
      .rw-stageNo {width:22px;height:22px;border-radius:50%;display:grid;place-items:center;background:var(--soft);color:var(--accent-text);font-size:12px;font-weight:600;margin-top:1px}
      .rw-stage strong {display:block;font-size:13px;font-weight:600;margin-bottom:2px}
      .rw-stage p {margin:0;color:var(--muted);font-size:12.5px;line-height:1.65}
      .rw-checks {margin:0;padding-left:18px;color:var(--muted);font-size:12.5px;line-height:1.7}
      .rw-designFoot {border-top:1px solid var(--line);padding-top:11px;display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline}
      .rw-designFoot span {font-variant-numeric:tabular-nums}
      .rw-metricGroup {border-top:1px solid var(--line);padding:8px 0}
      .rw-metricGroup:first-of-type {border-top:0}
      .rw-metricGroup h4 {margin:4px 0 2px;font-size:13px;font-weight:600}
      .rw-metricGroup small {color:var(--muted);font-size:11px;font-weight:400}

    `;

    // ── small building blocks ───────────────────────────────────────────────

    const STATUS_TABS = [
      { id: 'all', label: '全部' },
      { id: 'running', label: '进行中' },
      { id: 'pending', label: '待执行' },
      { id: 'stopped', label: '已中止' },
      { id: 'sent', label: '待核实' },
      { id: 'done', label: '已完成' },
    ];

    function statusMeta(task) {
      if (task.status === 'waiting') return { label: '等待训练完成', className: 'ar-rowRunning' };
      if (task.status === 'stopped') return { label: '已中止', className: '' };
      if (task.status === 'sent') return { label: '待核实', className: '' };
      if (task.status === 'done') return { label: '已完成', className: 'ar-rowDone' };
      if (task.status === 'running') return { label: '进行中', className: 'ar-rowRunning' };
      return { label: '待执行', className: '' };
    }

    /**
     * States BACKLOG.md's 状态 column uses. The file is written by the agent, so
     * anything outside this list is the agent's own word: it stays readable in
     * place rather than being printed as the bare English cell.
     */
    const IDEA_STATUS = {
      pending: '待验证', done: '已验证', eligible: '待确认', running: '进行中',
      blocked: '已阻塞', accepted: '已采纳', rejected: '已弃用', discarded: '已弃用',
      discard: '已弃用', dropped: '已弃用',
    };

    function ideaStatus(idea) {
      if (idea.pending) return IDEA_STATUS.pending;
      if (idea.done) return IDEA_STATUS.done;
      const status = String(idea.status ?? '').trim();
      return IDEA_STATUS[status.toLowerCase()] ?? (status || '未登记');
    }

    /** Row glyph: a small numbered loop, matching the schedule page's quiet 16px glyph. */
    function RowGlyph({ task }) {
      return h('svg', {
        className: 'ar-rowGlyph', viewBox: '0 0 16 20', fill: 'none', 'aria-hidden': true,
      },
        task.status === 'done'
          ? h('path', {
              d: 'M3 10.5l3.2 3.2L13 6', stroke: 'currentColor',
              strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
            })
          : task.status === 'running'
            ? h('g', {},
                h('circle', { cx: 8, cy: 10, r: 5.4, stroke: 'currentColor', strokeWidth: 1.4, opacity: 0.35 }),
                h('path', { d: 'M8 4.6a5.4 5.4 0 0 1 5.4 5.4', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
              )
            : h('text', {
                x: 8, y: 14, textAnchor: 'middle', fontSize: 10,
                fill: 'currentColor', stroke: 'none',
              }, String(task.index + 1)),
      );
    }

    function TaskRow({ task, selected, onSelect, onDelete, onOpen, onContinue, busy, locked }) {
      const meta = statusMeta(task);
      const promptLine = (task.prompt || '').split('\n')[0];
      return h('li', {},
        h('div', {
          className: `ar-row${selected ? ' ar-rowSelected' : ''}${meta.className ? ' ' + meta.className : ''}`,
        },
          h('button', {
            type: 'button', className: 'ar-rowMain',
            'aria-label': task.title || promptLine, 'aria-expanded': selected,
            onClick: () => onSelect(task.index),
          },
          h(RowGlyph, { task }),
          h('span', { className: 'ar-rowContent' },
            h('span', { className: 'ar-rowTitle' }, `${task.index + 1}. ${task.title || promptLine.slice(0, 60)}`),
            h('span', { className: 'ar-rowSummary' },
              h('span', { className: 'ar-meta' }, meta.label),
              task.title
                ? h('span', { className: 'ar-meta' }, promptLine.slice(0, 80))
                : null,
            ),
          ),
          ),
          h('span', { className: 'ar-rowActions' },
            task.status === 'stopped' && task.sessionId && h('button', {
              type: 'button', className: 'ar-btn ar-btnPrimary', disabled: busy || locked,
              title: locked ? '请等待当前任务完成' : '在原对话中继续未完成的任务',
              onClick: () => { void onContinue(task); },
            }, '继续执行'),
            task.sessionId && h('button', {
              type: 'button', className: 'ar-btn ar-btnOutline',
              onClick: () => { void onOpen(task.sessionId); },
            }, '打开关联对话'),
            task.status === 'pending' && !task.ideaId && !task.sessionId
              ? h('button', {
                  type: 'button', className: 'ar-iconBtn ar-iconBtnDanger',
                  title: '删除该任务', 'aria-label': `删除任务 ${task.index + 1}`,
                  disabled: busy,
                  onClick: (e) => { e.stopPropagation(); onDelete(task.index); },
                }, '✕')
              : null,
          ),
        ),
      );
    }

    // ── the panel ───────────────────────────────────────────────────────────

    const ModelRuntime = React.createContext(null);
    function Panel({ onOpenSession, modelHost, useMobile, useDocumentPortal }) {
      const [project, setProject] = React.useState(null);
      return h(ModelRuntime.Provider, { value: { modelHost, useMobile, useDocumentPortal } }, project
        ? h(Detail, { key: project.id, project, onOpenSession, onBack: () => setProject(null) })
        : h(ProjectList, { onEnter: setProject }));
    }

    function projectStatus(project) {
      if (project.chainActive) return '执行中';
      if (project.lab) return project.problem ? '需处理' : project.lab.total ? '已暂停' : '待启动';
      if (project.problem || project.counts?.stopped) return '需处理';
      if (project.ideas || project.counts?.pending || !project.counts?.total) return '待启动';
      return project.counts.done === project.counts.total ? '已完成' : '需处理';
    }

    function ProjectList({ onEnter }) {
      const [projects, setProjects] = React.useState(null);
      const [editing, setEditing] = React.useState(false);
      const [filter, setFilter] = React.useState('全部');
      const [query, setQuery] = React.useState('');
      const visible = (projects ?? []).filter(p =>
        (filter === '全部' || projectStatus(p) === filter) &&
        [p.name, p.workspace].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
      const [error, setError] = React.useState('');
      const path = '/api/auto-round/projects';
      const [busyId, setBusyId] = React.useState(null);
      const [controlError, setControlError] = React.useState(null);
      const [revision, setRevision] = React.useState(0);
      async function toggleProject(p) {
        if (busyId) return;
        setBusyId(p.id);
        setControlError(null);
        try {
          const response = await fetch(API_CONTROL + '?project=' + encodeURIComponent(p.id), {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: p.paused ? 'resume' : 'pause' }),
          });
          if (!response.ok) throw new Error((await response.json()).error || '操作失败');
        } catch (err) {
          setControlError({ id: p.id, message: err.message });
        } finally {
          setRevision(revision + 1);
        }
      }
      React.useEffect(() => {
        let disposed = false;
        let timer;
        async function refreshProjects() {
          try {
            const response = await fetch(path, { cache: 'no-store' });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || '读取大任务失败');
            if (!disposed) {
              setProjects(data); setError('');
              setControlError(prev => prev && data.some(p => p.id===prev.id && p.chainActive && !p.paused) ? null : prev);
            }
          } catch (err) {
            if (!disposed) setError(err.message);
          } finally {
            if (!disposed) timer = setTimeout(refreshProjects, 5000);
          }
        }
        void refreshProjects().then(() => { if (!disposed && revision) setBusyId(null); });
        return () => { disposed = true; clearTimeout(timer); };
      }, [revision]);
      return h('div', { className: 'ar-page' },
        h('style', null, css),
        h('div', { className: 'ar-split' },
        h('div', { className: 'ar-scroll rw rw-home', inert: editing ? '' : undefined }, h('div', { className: 'ar-content' },
          h('div', { className: 'rw-top' },
            line(h('h1', null, '自主科研'),projects && hint(projects.length+' 个项目')),
            h('button', { className: 'ar-btn ar-btnPrimary', type: 'button', disabled: editing,
              onClick: () => setEditing(true) }, '＋ 新建科研任务'),
          ),
          h('div',{className:'rw-row rw-tools'},
          h('div', { className: 'rw-tabs', role: 'group', 'aria-label': '大任务状态' },
            ['全部', '执行中', '待启动', '已暂停', '需处理', '已完成'].map(label =>
              h('button', { key: label, type: 'button', 'aria-pressed': label === filter,
                onClick: () => setFilter(label) }, label))),
            h('input', { type: 'search', placeholder: '搜索项目或工作区', 'aria-label': '搜索大任务或工作区',
              value: query, onChange: e => setQuery(e.target.value) })),
          projects && !visible.length && h('div', { className: 'ar-empty' }, '没有匹配的大任务'),
          error && h('p', { role: 'alert', className: 'ar-error' }, error),
          !projects && !error && h('p', null, '正在读取大任务…'),
          visible.map(p => {
            const c = p.counts;
            const pct = c?.total ? Math.round(c.done * 100 / c.total) : 0;
            const stats = c ? [`已完成 ${c.done}/${c.total}`, c.running && '执行中 ' + c.running,
              c.stopped && '已中止 ' + c.stopped, c.sent && '待核实 ' + c.sent,
              p.ideas != null ? '科研清单待办 ' + p.ideas : '待执行 ' + c.pending].filter(Boolean).join(' · ') : '';
            const blocked = p.lab?.blocked;
            const action = p.paused ? '启动' : '暂停';
            const status = projectStatus(p);
            const numbers = p.lab && [['累计阶段',p.lab.total],['完成实验',p.lab.experiments],['有效灵感',p.lab.effective],['待验证',p.ideas]];
            const hint = p.paused ? (p.chainActive ? '恢复自动接续' : c?.stopped ? '先复验已有结果，再继续执行' : '启动科研') : '本轮结束后暂停，不中断当前训练';
            const message = controlError?.id === p.id ? controlError.message : blocked || p.problem;
            return h('div', { key:p.id, className:'ar-projectRow' },
              h('button', { type: 'button', className: 'ar-project', 'aria-label': p.name + (p.lab ? ' · 科研概览' : ' · 查看子任务'), onClick: () => onEnter(p) },
              h('span', { className: 'ar-projectInfo' },
                h('span',{className:'rw-line'},h('span', { className: 'ar-projectName' }, p.name),
                  pill(blocked?'实验受阻':p.lab?.recheck && !p.chainActive?'待验收':status,blocked||status==='需处理'?'bad':p.chainActive?'good':''),
                  p.workspace && h('small',null,p.workspace)),
                p.lab ? h('span',{className:'rw-numbers'},numbers.map(([name,value])=>value!=null &&
                  h('span',{key:name},h('b',null,value),h('small',null,name)))) : h('span',{className:'ar-summary'},stats),
                p.lab && h('span', { className:'rw-recent',title:p.lab.latest||p.lab.goal }, p.lab.latest ? '最近完成 · ' + p.lab.latest : p.lab.goal),
                p.lab?.waiting && h('span', { className:'ar-summary' }, '等待训练完成，原对话将继续验收'),
                p.lab && p.chainActive && p.paused && h('span', { className:'ar-summary' }, '本轮结束后暂停'),
                !p.lab && c?.total > 0 && h('span', { className: 'ar-progressTrack' },
                  h('span', { className: 'ar-progressFill', style: { width: pct + '%' } })),
              )),
              h('div',{className:'rw-line rw-homeActions'},
              link(p.lab ? '科研概览 →' : '查看子任务 →',()=>onEnter(p)),
              p.lab && h('button', {
                type:'button', className:'ar-projectToggle ' + (p.paused ? 'start' : 'pause'),
                  title:blocked?'请先核对失败原因和已有产物，再重试当前编号':hint, 'aria-label':action + ' · ' + p.name, disabled:Boolean(busyId),
                onClick: () => toggleProject(p),
              }, h('svg', { width:14, height:14, viewBox:'0 0 16 16', fill:'currentColor', 'aria-hidden':true },
                h('path', { d:p.paused ? 'M3 1.5v13L14 8z' : 'M3 2h4v12H3zM9 2h4v12H9z' })),
                busyId === p.id ? '处理中…' : action)),
              message && h('div',{className:'rw-warning',role:'alert'},
                h('strong',null,controlError?.id===p.id?'操作失败':blocked?'实验受阻':p.lab?.recheck?'验收异常':'需处理'),
                h('span',null,(p.lab?.activeIdeaId?'#'+p.lab.activeIdeaId+' · ':'')+message)),
            );
          }),
        )),
        editing && h(LabForm, { onClose: () => setEditing(false), onSaved: onEnter }),
        ),
      );
    }

    /**
     * One single-select row value: a quiet 32px face that opens the host's own
     * menu material (translucent fill, 40px backdrop blur, prominent elevation,
     * 34px rows) instead of the OS select popup, which cannot be sized, styled,
     * or kept inside the window.
     *
     * The menu mounts beside its trigger and is placed with `position: fixed`.
     * A container-query ancestor makes that box lay out against the ancestor
     * rather than the viewport, so placement reads the box's own origin at
     * (0, 0) first and offsets the final coordinates by it. Opening, then,
     * never depends on which mount point hosts the form.
     */
    function Picker({ value, options, onChange, disabled }) {
      const [open, setOpen] = React.useState(false);
      const triggerRef = React.useRef(null);
      const menuRef = React.useRef(null);
      const current = options.find(option => option.id === value) ?? options[0];
      React.useLayoutEffect(() => {
        if (!open) return;
        const menu = menuRef.current;
        const trigger = triggerRef.current;
        if (!menu || !trigger) return;
        menu.style.top = '0px'; menu.style.left = '0px';
        menu.style.width = '240px'; menu.style.maxHeight = 'none';
        const origin = menu.getBoundingClientRect();
        const anchor = trigger.getBoundingClientRect();
        const width = Math.min(Math.max(anchor.width, 240), 320, window.innerWidth - 16);
        menu.style.width = width + 'px';
        const natural = Math.min(menu.scrollHeight, 340);
        const below = window.innerHeight - anchor.bottom - 12;
        const above = anchor.top - 12;
        // Flip above the trigger only when the row below cannot show a few
        // choices and the space above is genuinely larger.
        const upward = below < Math.min(natural, 160) && above > below;
        const room = Math.max(120, Math.min(340, upward ? above : below));
        menu.style.maxHeight = room + 'px';
        const height = Math.min(natural, room);
        const top = upward ? anchor.top - 6 - height : anchor.bottom + 6;
        const left = Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8));
        menu.style.top = (top - origin.top) + 'px';
        menu.style.left = (left - origin.left) + 'px';
        const selected = menu.querySelector('[aria-selected="true"]') ?? menu.firstElementChild;
        selected?.focus({ preventScroll: true });
        selected?.scrollIntoView({ block: 'nearest' });
      }, [open]);
      React.useEffect(() => {
        if (!open) return;
        // No document under the render tests' bare module realm: the menu then
        // simply behaves as a controlled list without outside dismissal.
        if (typeof document === 'undefined') return;
        const dismiss = event => {
          if (menuRef.current?.contains(event.target)) return;
          if (triggerRef.current?.contains(event.target)) return;
          setOpen(false);
        };
        // A wheel over the list scrolls the menu's own rows; only a scroll
        // anywhere else moves the anchor out from under the box.
        const inside = target => Boolean(menuRef.current && target && target.nodeType && menuRef.current.contains(target));
        const away = event => { if (!inside(event?.target)) setOpen(false); };
        const key = event => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        };
        document.addEventListener('pointerdown', dismiss, true);
        window.addEventListener('scroll', away, true);
        window.addEventListener('resize', away);
        document.addEventListener('keydown', key, true);
        return () => {
          document.removeEventListener('pointerdown', dismiss, true);
          window.removeEventListener('scroll', away, true);
          window.removeEventListener('resize', away);
          document.removeEventListener('keydown', key, true);
        };
      }, [open]);
      const move = event => {
        const rows = [...(menuRef.current?.querySelectorAll('[role="option"]') ?? [])];
        const at = rows.indexOf(document.activeElement);
        const step = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1
          : event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : null;
        if (step === null) return;
        event.preventDefault();
        rows[Math.max(0, Math.min(step, rows.length - 1))]?.focus();
      };
      return h(React.Fragment, null,
        h('button', {
          ref: triggerRef, type: 'button', className: 'ar-setValue', disabled,
          'aria-haspopup': 'listbox', 'aria-expanded': open,
          onClick: () => setOpen(!open),
          onKeyDown: event => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            setOpen(true);
          },
        },
          h('span', { className: 'ar-setValueLabel' }, current?.label ?? '—'),
          h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
            h('path', { d: 'M4 6.5 8 10.5 12 6.5', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))),
        open && h('div', { ref: menuRef, className: 'ar-menu', role: 'listbox', tabIndex: -1, onKeyDown: move },
          options.map(option => h('button', {
            key: option.id, type: 'button', role: 'option', className: 'ar-menuRow',
            'aria-selected': option.id === value, title: option.hint,
            onClick: () => { onChange(option.id); setOpen(false); },
          },
            h('span', { className: 'ar-menuLabel' }, option.label),
            option.hint ? h('span', { className: 'ar-menuHint' }, option.hint) : null,
            option.id === value ? h('span', { className: 'ar-menuCheck', 'aria-hidden': 'true' }, '✓') : null))));
    }

    const basePrompt = '每轮完成一个可复现的深度学习科研阶段。优先续跑未完成的工作，遵守项目实验协议，避免数据泄漏，记录真实指标、负结果、证据和下一步。';
    const permissionLabels = { 'read-only': '只读', 'workspace-write': '工作区写入', 'danger-full-access': '完全访问' };
    const permissionLabel = value => permissionLabels[value] ?? '工作区写入';

    // Render the host's actual menu with a task-local directory. Calling the
    // conversation's inject/select would edit a live session and global defaults.
    function TaskModel({ value, change, teamDefault, locked }) {
      const { modelHost: ctx, useMobile, useDocumentPortal } = React.useContext(ModelRuntime);
      const [catalog, setCatalog] = React.useState(null);
      const [error, setError] = React.useState('');
      const [revision, reload] = React.useReducer(n => n + 1, 0);
      React.useEffect(() => {
        if (!ctx?.loadCatalog) return;
        let disposed = false;
        setError('');
        (async () => {
          const response = await ctx.loadCatalog();
          if (!response.ok) throw new Error(response.error.message);
          if (!disposed) { setCatalog(response.value); setError(''); }
        })().catch(err => { if (!disposed) setError(err.message); });
        return () => { disposed = true; };
      }, [ctx, revision]);
      const directory = React.useMemo(() => {
        const snapshot = { current:value.modelSelection ?? catalog?.default ?? null,
          groups:catalog?.groups ?? [], failures:catalog?.failures ?? [], pending:null,
          status:catalog ? 'ready' : 'loading', error:null };
        return { subscribe:() => () => {}, getSnapshot:() => snapshot };
      }, [value.modelSelection, catalog]);
      if (!ctx?.loadCatalog) return null;
      const seat = 'conversation.input.model';
      const entries = key => ctx.slots.entriesOfSlot?.(key) ?? [];
      const model = entries(seat)[0];
      const option = entries(seat+'.options').find(e => e.options.id === 'agent-team');
      const pane = entries(seat+'.pane').find(e => e.options.key === 'agent-team');
      const enabled = value.teamEnabled ?? teamDefault ?? false;
      const local = patch => change(old => ({ ...old, ...patch }));
      const renderSlot = (key, props, opts) => {
        if (key === seat+'.label') return opts?.fallback;
        if (!option || !pane) return null;
        const entry = key === seat+'.options' ? option : pane;
        return h(entry.component, { ...props, t:ctx.locale.bind(entry.locale),
          useSession:fn => fn({ subagent:null }), useSessions:fn => fn({ byId:{} }),
          useProjection:name => name === 'agentTeam' ? { enabled } : { lastUsed:null },
          selectTeamMode:async teamEnabled => { local({ teamEnabled }); return null; },
          requestDisableConfirmation:() => local({ teamEnabled:false }) });
      };
      return h('div', { className:'ar-setting ar-model', onKeyDown:e => {
        if (e.key === 'Escape') e.stopPropagation();
        if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault();
      } },
        h('div',{className:'ar-modelInfo'},'模型与推理强度',
          h('small',null,'智能体团队 · '+(value.teamEnabled==null?'跟随系统':enabled?'已启用':'已关闭')),
          (value.modelSelection || value.teamEnabled != null) ? h('button', { type:'button', disabled:locked,
            className:'ar-modelReset', title:'保存后，新对话的模型、推理强度和智能体团队将跟随 DSH 设置',
            onClick:() => change({ modelSelection:null, teamEnabled:null }) }, '模型、推理强度和团队改用系统默认')
            : h('small',null,'模型与推理强度跟随系统')),
        error || !model ? h(React.Fragment, null,
          h('span', { className:'ar-error', role:'alert' }, error ? '模型目录加载失败：' + error : 'DSH 模型菜单未就绪'),
          h('button', { type:'button', className:'ar-modelReset', disabled:locked, onClick:reload }, '重试加载模型')) :
          h(model.component, { locked, available:true, directory, load:reload,
            select:async modelSelection => { local({ modelSelection }); return { ok:true }; },
            t:ctx.locale.bind(model.locale), resolveText:v => ctx.locale.resolveText(v),
            useMobile:useMobile ?? (() => false), useDocumentPortal:useDocumentPortal ?? (() => React.Fragment), renderSlot }));
    }

    function LabForm({ project, state, onClose, onSaved }) {
      const lab = state?.lab;
      const originalName = lab?.name ?? project?.name ?? '';
      const [name, setName] = React.useState(originalName);
      const [goal, setGoal] = React.useState(lab?.goal ?? (project?.name === '脑机接口科研'
        ? '提高运动想象脑电解码的泛化性能，验证有科研价值的模型改进，保证对照公平且结果可复现。' : ''));
      const [content, setContent] = React.useState(lab?.prompt ?? state?.defaultInstructions ?? basePrompt);
      const [templates,setTemplates]=React.useState(lab?.promptTemplates);
      const lockedPrompts=Boolean(state?.chainActive || lab?.live || lab?.waiting);
      const preview=templates?.main.replace(/\{\{(goal|prompt)\}\}/g,(_,key)=>key==='goal'?goal.trim():content.trim());
      const promptField=(key,title,help,rows)=>h('label',{className:'ar-field'},title,
        h('small',null,help),
        h('textarea',{rows,required:true,readOnly:lockedPrompts,disabled:saving,value:templates[key],
          onChange:e=>setTemplates({...templates,[key]:e.target.value})}));
      const [workspace, setWorkspace] = React.useState('default');
      const [memory, setMemory] = React.useState(lab?.memory ?? state?.defaultMemory ?? 'isolated');
      const [permission, setPermission] = React.useState(lab?.permission ?? state?.permission ?? 'workspace-write');
      const [preferences, setPreferences] = React.useState(() => ({
        modelSelection:lab?.modelSelection, teamEnabled:lab?.teamEnabled
      }));
      const [choices, setChoices] = React.useState([]);
      const [saving, setSaving] = React.useState(false);
      const [error, setError] = React.useState('');
      const path = '/api/auto-round/projects';
      React.useEffect(() => {
        if (project) return;
        const controller = new AbortController();
        fetch(path + '?setup=1', { signal: controller.signal, cache: 'no-store' })
          .then(async res => {
            if (!res.ok) throw new Error('无法获取工作区');
            const options = await res.json();
            setChoices(options);
            if (options.length) setWorkspace(options[0].id);
            if (!options.length) setError('请先在 DSH 添加工作区。');
          }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
        return () => controller.abort();
      }, []);
      const valid = Boolean((project || choices.length) && name.trim() && goal.trim() && content.trim() &&
        (!templates || (preview.trim() && templates.correction.trim() && templates.continuation.trim())));
      async function save(e) {
        e.preventDefault();
        if (!valid || saving) return;
        setSaving(true);
        setError('');
        try {
          const endpoint = project ? '/api/auto-round/research?project=' + encodeURIComponent(project.id) : path;
          const response = await fetch(endpoint, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ source: 'lab', name: name.trim(), goal: goal.trim(), content: content.trim(), promptTemplates:templates, workspace, memory, permission, ...preferences }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || '保存失败');
          if (project && name.trim() !== originalName && result.name !== name.trim())
            throw new Error('后端未确认改名。请重启 DSH 加载新版插件，再核对设置。');
          await onSaved(result);
        } catch (err) { setError(err.message); setSaving(false); }
      }
      const label = project ? (lab ? '科研设置' : '切换到自主科研') : '新建科研任务';
      const fixed = (key, value) => h('div', { className: 'ar-setting' }, key, h('span', null, value));
      const picker = (key, value, set, options) => h('div', { className: 'ar-setting' }, key,
        h(Picker, { value, options, onChange: set, disabled: saving }));
      return h('form', { className: 'ar-create', 'aria-label': label, onSubmit: save,
        onKeyDown: e => { if (e.key === 'Escape' && !saving && !e.nativeEvent?.isComposing) onClose(); } },
        h('header', { className: 'ar-createHead' }, h('h2', null, label),
          h('button', { type: 'button', className: 'ar-iconBtn', 'aria-label': '关闭', onClick: onClose, disabled: saving }, '×')),
        h('div', { className: 'ar-createBody' },
          h('label', { className: 'ar-field' }, '大任务名称',
            h('input', { autoFocus: true, required: true, maxLength: 60, value: name, disabled: saving,
              placeholder: '例如：实验主题或研究方向', onChange: e => setName(e.target.value) })),
          lockedPrompts && h('p',{className:'ar-summary'},'本轮尚未结束，提示词只读。'),
          h('label', { className: 'ar-field' }, '长期科研目标',
            h('textarea', { required: true, rows: 2, value: goal, readOnly:lockedPrompts, disabled: saving,
              placeholder: '说明数据集、优化方向和主要评价指标', onChange: e => setGoal(e.target.value) })),
          h('label', { className: 'ar-field' }, '通用科研提示词',
            h('textarea', { required: true, rows: 3, value: content, readOnly:lockedPrompts, disabled: saving,
              placeholder: '每个独立对话都使用这一份指令', onChange: e => setContent(e.target.value) })),
          templates && h('details',{className:'ar-prompts',open:true},
            h('summary',null,'完整提示词与运行约定'),
            promptField('main','每轮主提示词','{{goal}} 和 {{prompt}} 分别引用上面的目标和通用提示词。删除占位符后，对应内容不再发送。修改文件路径和提交格式可能导致验收失败。',12),
            h('details',null,h('summary',null,'预览保存后的完整主提示词'),h('pre',null,preview)),
            promptField('correction','验收补正提示词','仅在需要补正时发送。{{reason}} 会替换为当次验收原因。',5),
            promptField('continuation','原对话续写提示词','输出达到上限后，自动续写和手动续写共用此文本。',4)),
          h('section',null,h('h3',{className:'ar-groupTitle'},'运行设置'),
          h('div', { className: 'ar-settings' },
            project ? fixed('关联工作区', state.workspace) : picker('关联工作区', workspace, id => {
              setWorkspace(id); setMemory('isolated');
            }, choices.map(w => ({ id: w.id, label: w.name, hint: w.cwd }))),
            lab ? fixed('科研记忆', memory === '.' ? '工作区根目录' : memory === 'satrans' ? 'satrans/' : '独立目录') :
              picker('科研记忆', memory, setMemory, [
                { id: 'isolated', label: '新建独立目录' },
                { id: '.', label: '工作区根目录' },
                { id: 'satrans', label: choices.find(w => w.id === workspace)?.memory === 'satrans' ? 'satrans/（已有清单）' : 'satrans/' },
              ]),
            h(TaskModel, { value:preferences, change:setPreferences, locked:saving, teamDefault:state?.teamDefault ?? choices[0]?.teamDefault }),
            picker('新建会话权限', permission, setPermission, [
              { id: 'read-only', label: '只读', hint: '只能读取工作区，任何写入都会被拒绝' },
              { id: 'workspace-write', label: '工作区写入', hint: '可写工作区和临时目录，越界操作需审批' },
              { id: 'danger-full-access', label: '完全访问', hint: '任何位置可写，无需审批，适合无人值守' },
            ]))),
          h('details', { className:'ar-rules' },h('summary',null,'持续科研规则'),
            h('p',null,'每轮在独立对话中自主选题。灵感不足时提出可验证假设，队列耗尽后先总结再探索。开启自动接续后，验收通过即进入下一轮。')),
          h('p', { className: 'ar-summary' }, lab
            ? '提示词从下一次投递生效，运行设置仅用于新对话。保存不会中断训练或自动续跑。'
            : '每轮自动附加同一份验收约定。保存后需手动启动，持续运行会消耗模型额度和训练资源。'),
          project && !lab && h('p', { className: 'ar-summary' }, '保留旧对话和已执行记录。尚未执行的灵感由智能体从清单自主选择。'),
          !project && h('p', { className: 'ar-summary' }, '创建时会自动调用大模型，按任务目标与实验上下文识别应展示的指标、评价维度与模型设计；模型不可用时改用规则推断，可在任务设置中重新识别。')),
        h('footer', { className: 'ar-createFoot' },
          error && h('span', { className: 'ar-error', role: 'alert' }, error),
          h('button', { className: 'ar-btn ar-cancel', type: 'button', disabled: saving, onClick: onClose }, '取消'),
          h('button', { className: 'ar-btn ar-btnPrimary', type: 'submit', disabled: saving || !valid }, saving ? (project ? '保存中…' : '正在识别指标…') : project ? '保存设置' : '创建')));
    }

    function groupExperiments(experiments, ideas, outcomes) {
      const status = new Map(ideas.map(i => [String(i.id), i.status]));
      const groups = { good:[], bad:[], unknown:[] };
      if (outcomes) {
        const records = new Map(experiments.map(r=>[r.runId,r]));
        for (const {run_id,verdict} of outcomes) {
          const r=records.get(run_id);
          if (r) groups[verdict].push({r,decision:status.get(String(r.ideaId)) || ''});
        }
        return groups;
      }
      const seen = new Set();
      for (const r of [...experiments].reverse()) {
        const id = String(r.ideaId ?? '');
        if (id && seen.has(id)) continue;
        seen.add(id);
        // Final backlog decisions cover revisions and multi-gate experiments.
        // Reference comparisons in the narrative can have the opposite verdict.
        const decision = status.get(id) || '';
        let verdict;
        if (/discard|未晋级|未过线|淘汰|止步|passed\s*=\s*false/i.test(decision)) verdict = false;
        else if (/passed\s*=\s*true|晋级|保留作|\bkeep\b/i.test(decision)) verdict = true;
        else verdict = r.metrics?.passed ?? r.metrics?.gate_passed ?? r.metrics?.both_gates_passed;
        groups[verdict === true ? 'good' : verdict === false ? 'bad' : 'unknown'].push({r, decision});
      }
      return groups;
    }


    const pct = v => Number.isFinite(v) ? (v*100).toFixed(2)+'%' : '—';
    const pp = v => Number.isFinite(v) ? (v>0?'+':'')+v.toFixed(2)+' pp' : '—';
    const dateOf = v => v ? new Date(v).toLocaleDateString('zh-CN') : '—';
    const pill = (label,tone='')=>h('span',{className:'rw-pill '+tone},label);
    const link = (text,click)=>h('button',{type:'button',className:'rw-link',onClick:click},text);
    const line = (...children)=>h('div',{className:'rw-line'},...children);
    const rowOf = (...children)=>h('div',{className:'rw-row'},...children);
    const card = (...children)=>h('section',{className:'rw-card'},...children);
    const heading = text=>h('h2',null,text);
    const hint = text=>h('small',null,text);
    const LEGACY_EEG = lab => (lab?.results||[]).some(r=>r.metrics?.graz_t_run5===true||r.metrics?.hier_mean_acc!=null||r.metrics?.supcon48a_dev_accuracy!=null||r.metrics?.ea_topo_dev_accuracy!=null);
    function clientUnit(key){
      if(/(_ms|millis?)$/i.test(key)) return 'ms';
      if(/(^|_)(bytes?|size|b)$/i.test(key)||/bytes?$/i.test(key)) return 'B';
      if(/(_s|_sec|seconds?|times?|latency|duration)$/i.test(key)) return 's';
      if(/(_pct|_percent)$/i.test(key)) return 'pct';
      if(/(^|_)pp(_|$)/i.test(key)) return 'pp';
      if(/(passed|pass|valid|ok|exact|adopted)$/i.test(key)) return 'bool';
      return 'number';
    }
    function clientBetter(key,unit){
      if(/(err|error|wrong|loss|latency|time|duration|bytes?|size|cost)/i.test(key)) return 'lower';
      if(/(acc|accuracy|speedup|improve|gain|f1|auc|recall|precision)/i.test(key)) return 'higher';
      return unit==='bool'?'higher':'none';
    }
    // Resolve the task-specific display profile. Older snapshots without one fall
    // back to the legacy EEG branch or a minimal profile inferred from metrics.
    function profileFor(lab){
      const p=lab?.metricProfile;
      if (p && typeof p==='object' && !Array.isArray(p)){
        if (p.kind==='eeg' || (Array.isArray(p.metrics) && p.metrics.length)) return {
          version:1, kind:p.kind||'generic', label:p.label||'', summary:p.summary||'', source:p.source||'heuristic',
          warning:p.warning||'', primary:p.primary||null, chart:p.chart||{}, metrics:p.metrics||[],
          dimensions:Array.isArray(p.dimensions)?p.dimensions:[], modelDesign:p.modelDesign||null,
        };
        if (p.kind==='eeg' || LEGACY_EEG(lab)) return {kind:'eeg',metrics:[],dimensions:[],chart:{},primary:null,label:p.label||'脑机接口科研'};
      }
      if (LEGACY_EEG(lab)) return {kind:'eeg',metrics:[],dimensions:[],chart:{},primary:null,label:'脑机接口科研'};
      const counts=new Map();
      for (const r of lab?.results||[]){
        if (r?.phase && r.phase!=='experiment') continue;
        for (const [k,v] of Object.entries(r?.metrics||{})) if (typeof v==='number' && Number.isFinite(v)) counts.set(k,(counts.get(k)||0)+1);
      }
      const keys=[...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,6).map(([k])=>k);
      const metrics=keys.map(k=>{const unit=clientUnit(k); return {key:k,label:k,unit,better:clientBetter(k,unit),dimension:'core',hint:''}});
      const primary=keys[0]||null;
      return {version:1,kind:'generic',label:lab?.name||'科研任务',summary:'',source:'heuristic',warning:'',
        primary,chart:{metric:primary,title:'实验进展',note:'按验收顺序排列。'},metrics,
        dimensions:keys.length?[{id:'core',title:'任务指标',hint:''}]:[],modelDesign:null};
    }
    function metricDef(profile,key){
      const found=profile?.metrics?.find(m=>m.key===key);
      if (found) return found;
      const unit=clientUnit(key);
      return {key,label:key,unit,better:clientBetter(key,unit),dimension:'core',hint:''};
    }
    const trimNum=v=>{
      if (!Number.isFinite(v)) return '—';
      const abs=Math.abs(v);
      const digits=abs>=100?2:abs>=10?2:abs>=1?3:4;
      return v.toLocaleString('zh-CN',{maximumFractionDigits:digits});
    };
    function fmtMetric(def,v){
      if (v===null||v===undefined||v==='') return '—';
      if (typeof v==='boolean') return v?'是':'否';
      if (typeof v!=='number'||!Number.isFinite(v)) return String(v);
      const unit=def?.unit||'number';
      if (unit==='bool') return v?'是':'否';
      if (unit==='pct') return trimNum(v)+'%';
      if (unit==='pp') return (v>0?'+':'')+trimNum(v)+' pp';
      if (unit==='B'){
        const a=Math.abs(v);
        if (a>=1048576) return trimNum(v/1048576)+' MB';
        if (a>=1024) return trimNum(v/1024)+' KB';
        return trimNum(v)+' B';
      }
      if (unit==='s') return trimNum(v)+' s';
      if (unit==='ms') return trimNum(v)+' ms';
      if (unit==='count') return Number.isInteger(v)?String(v):trimNum(v);
      return trimNum(v);
    }
    function signedDelta(def,d){
      if (!Number.isFinite(d)) return null;
      const a=Math.abs(d);
      let body;
      if (def?.unit==='B'){body=a>=1048576?trimNum(a/1048576)+' MB':a>=1024?trimNum(a/1024)+' KB':trimNum(a)+' B'}
      else if (def?.unit==='pct') body=trimNum(a)+'%';
      else if (def?.unit==='s') body=trimNum(a)+' s';
      else if (def?.unit==='ms') body=trimNum(a)+' ms';
      else if (def?.unit==='count') body=trimNum(a);
      else body=trimNum(a);
      return (d>0?'+':'−')+body;
    }
    function deltaTone(def,d,eps=1e-12){
      if (!Number.isFinite(d)||Math.abs(d)<=eps) return '';
      if (def?.better==='lower') return d<0?'good':'bad';
      if (def?.better==='higher') return d>0?'good':'bad';
      return '';
    }
    function statFor(rows,metric){
      const list=rows.map(x=>({x,v:x.r.metrics?.[metric.key]}))
        .filter(p=>(typeof p.v==='number'&&Number.isFinite(p.v))||typeof p.v==='boolean');
      if (!list.length) return null;
      const numeric=list.filter(p=>typeof p.v==='number');
      const last=list.at(-1), prev=list.at(-2);
      let best=null;
      if (numeric.length && metric.better!=='none'){
        best=(metric.better==='lower'?Math.min:Math.max)(...numeric.map(p=>p.v));
        const bestPoint=numeric.find(p=>p.v===best);
        best={value:best,point:bestPoint};
      }
      const delta=numeric.length>=2&&typeof last.v==='number'&&typeof prev.v==='number'?last.v-prev.v:null;
      return {latest:last.v,lastRun:last.x,prev:prev?.v,delta,count:list.length,best};
    }
    const segment = (options,value,change)=>h('div',{className:'rw-tabs'},options.map(x=>h('button',{key:x,type:'button','aria-pressed':value===x,onClick:()=>change(x)},x)));
    const matchText = (s,q)=>String(s||'').toLowerCase().includes(q.trim().toLowerCase());
    const topic = s=>[
      ['可靠性',/预警|拒识|不确定/],['融合与集成',/集成|融合|ensemble/i],
      ['损失与训练',/SupCon|损失|正则|对比学习|正对/i],['数据增强',/增强|dropout|TTA/i],
      ['对齐与迁移',/对齐|迁移|漂移/],['信号与特征',/信号|特征|频|双谱|CSP/i],
      ['模型结构',/网络|层次|分层|分类头|注意力|图传播|topo/i]
    ].find(([,re])=>re.test(s))?.[0] || '其他';
    const tones={good:'有效',bad:'无效',unknown:'未判定',pending:'待验证',waiting:'待验收',running:'进行中',past:'历史记录'};
    // Only compare known Graz T run5 primary endpoints. Auxiliary and external scores stay separate.
    const eegFields={
      31:['topo4_accuracy','','','拓扑注意力'],32:['ea_dev_accuracy','ea_vs_none_delta_pp','','欧氏对齐'],
      33:['aux_dev_accuracy','aux_vs_topo4_delta_pp','aux_vs_topo4_improved_subjects','脚部辅助头'],
      34:['ea_topo_dev_accuracy','ea_topo_vs_topo4_delta_pp','ea_topo_improved_subjects','EA + Topo4'],
      35:['accuracy','delta_pp_vs_idea34','','特征空间对齐'],36:['accuracy','delta_pp_vs_idea34','','自适应对齐'],
      38:['supcon48a_dev_accuracy','supcon48a_vs_ea_topo4_delta_pp','supcon48a_improved_subjects','SupCon · λ=0.4'],
      39:['','delta_vs_idea34_pp','','冻结类原型'],40:['','delta_pp_vs_idea34','','自适应谱掩码'],
      41:['supcon80_dev_accuracy','supcon80_vs_idea38a_delta_pp','supcon80_improved_subjects','SupCon · λ=0.8'],
      42:['accuracy','delta_pp_vs_38a','','EMA 权重平均'],43:['accuracy','delta_pp_vs_38a','','通道 Dropout'],
      44:['accuracy','delta_pp','','测试时增强'],45:['accuracy','delta_pp','','三种子集成'],
      46:['accuracy','','','DTW 时间对齐'],47:['','','','双谱特征筛选'],48:['','','','分歧预警'],
      49:['hier_mean_acc','delta_vs_idea38a_pp','','分层解码头'],50:['crossp_mean_acc','delta_vs_idea38a_pp','','同试次正对消融']
    };
    function describeRun(r,eeg,verdict,normalized) {
      const id=String(r.ideaId),m=r.metrics||{};
      if(!eeg) return {r,id,verdict,name:(r.title||'').replace(/^#\d+\s*/,'')||r.title,metrics:m};
      const spec=eeg && eegFields[id];
      const [a,d,i,name]=spec||['accuracy','delta_pp','',''];
      if(normalized?.protocol==='Graz T run5') return {r,id,verdict,name:name||r.title.replace(/^#\d+\s*/,''),
        ...normalized,score:normalized.single??normalized.ensemble};
      const ensemble=spec && ['45','46'].includes(id);
      return {r,id,verdict,name:name||r.title,score:m[a],delta:spec && id==='46' && Number.isFinite(m.frozen_control_accuracy)?
        (m.accuracy-m.frozen_control_accuracy)*100:m[d],improved:m[i||'improved_subjects'],
        single:spec && !ensemble?m[a]:undefined,ensemble:ensemble?m[a]:spec?m.hier_ens_acc??m.crossp_ens_acc:undefined};
    }

    function Trend({rows,inspect,mode,setMode}) {
      const field=mode==='单模型'?'single':'ensemble';
      const [zoom,setZoom]=React.useState(true);
      const all=rows.filter(x=>Number.isFinite(x[field]));
      const canZoom=all.some(x=>x[field]<.6)&&all.some(x=>x[field]>=.6);
      const points=zoom&&canZoom?all.filter(x=>x[field]>=.6):all;
      const values=points.map(x=>100*x[field]);
      const min=Math.min(...values),max=Math.max(...values);
      const step=[.5,1,2,5,10,20].find(n=>max-min<=5*n) || 20;
      const low=Math.max(0,Math.floor((min-step*.25)/step)*step);
      const high=Math.min(100,Math.ceil((max+step*.25)/step)*step);
      const ticks=Array.from({length:1+(high-low)/step},(_,i)=>high-i*step);
      const width=Math.max(550,44+38*points.length);
      const x=i=>63+(width-82)*(points.length===1 ? .5 : i/(points.length-1));
      const y=v=>146-124*(v-low)/(high-low);
      const coords=values.map((v,i)=>x(i)+','+y(v)).join(' ');
      const [focus,setFocus]=React.useState(null);
      const chosen=points.find(x=>x.r.runId===focus)||points.at(-1);
      return card(rowOf(heading('开发集准确率'),segment(['单模型','种子集成'],mode,v=>{setFocus(null);setMode(v)})),
        !chosen?hint('暂未记录可比较的开发集成绩'):h(React.Fragment,null,
        hint(field==='single'?'单模型均值 · 每个随机种子单独预测，分别计算准确率后取平均':'种子集成 · 先将各模型的预测概率等权平均，再计算准确率'),
        h('div',{className:'rw-scrollChart'},h('svg',{viewBox:'0 0 '+width+' 187',style:{minWidth:width*1.25},className:'rw-chart','aria-label':'Graz T run5，按验收顺序排列'},
          ticks.map(v=>h('g',{key:v},h('line',{x1:42,x2:width,y1:y(v),y2:y(v),stroke:'var(--line)',strokeDasharray:'4 4'}),
            h('text',{x:0,y:y(v)+4},v+'%'))),
          h('polygon',{points:coords+' '+x(values.length-1)+',146 '+x(0)+',146',fill:'var(--brand)',opacity:.065}),
          h('polyline',{points:coords,stroke:'var(--brand)',strokeWidth:2.4,fill:'none',strokeLinejoin:'round'}),
          h('line',{x1:42,x2:width,y1:y(max),y2:y(max),stroke:'var(--brand)',strokeDasharray:'5 5',opacity:.7}),
          points.map((item,i)=>h('g',{key:item.r.runId,role:'button',tabIndex:0,
            'aria-label':'#'+item.id+' '+item.name+' '+pct(item[field]),onMouseEnter:()=>setFocus(item.r.runId),onFocus:()=>setFocus(item.r.runId),
            onClick:()=>inspect(item),onKeyDown:e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();inspect(item)}}},
            h('circle',{cx:x(i),cy:y(values[i]),r:10,fill:'transparent'}),
            h('circle',{cx:x(i),cy:y(values[i]),r:chosen===item?6:4.5,stroke:'var(--paper)',strokeWidth:1.6,fill:item.verdict==='good'?'var(--brand)':'var(--subtle)'}),
            h('text',{x:x(i),y:165,textAnchor:'middle'},'#'+item.id),
            h('text',{className:'rw-value',x:x(i),y:180,textAnchor:'middle'},pct(item[field])))))),
        rowOf(link('#'+chosen.id+' '+chosen.name+' · '+pct(chosen[field]),()=>inspect(chosen)),hint('run5 · 虚线为最高观测值')),
        rowOf(hint('蓝点为有效灵感'+(zoom&&canZoom?' · 低于 60% 的实验另列 '+all.filter(x=>x[field]<.6).map(x=>'#'+x.id+' '+pct(x[field])).join('、'):'')),
          canZoom&&link(zoom?'显示全部实验':'聚焦 ≥60%',()=>setZoom(!zoom)))));
    }

    function ProgressChart({rows,profile,inspect}){
      const numericDefs=(profile.metrics||[]).filter(m=>m.unit!=='bool' && rows.some(x=>Number.isFinite(x.r.metrics?.[m.key])));
      const fallbackKeys=[];
      if (!numericDefs.length){
        for (const x of rows) for (const [k,v] of Object.entries(x.r.metrics||{})) if (typeof v==='number'&&Number.isFinite(v)&&!fallbackKeys.includes(k)) fallbackKeys.push(k);
      }
      const keys=(numericDefs.length?numericDefs.map(m=>m.key):fallbackKeys.slice(0,5));
      const ordered=[profile.chart?.metric,profile.primary,...keys].filter((k,i,a)=>k&&keys.includes(k)&&a.indexOf(k)===i);
      const [picked,setPicked]=React.useState(ordered[0]||null);
      React.useEffect(()=>{ if(!picked||!keys.includes(picked)) setPicked(ordered[0]||null); },[keys.join(),picked]);
      const title=profile.chart?.title||'实验进展';
      if (!keys.length) return card(heading(title),hint('暂无可绘制的数值指标；实验记录数值指标后将自动生成进展图。'));
      const key=picked&&keys.includes(picked)?picked:ordered[0]||keys[0];
      const def=metricDef(profile,key);
      const points=rows.map(x=>({x,r:x.r,v:x.r.metrics?.[key]})).filter(p=>Number.isFinite(p.v));
      const [focus,setFocus]=React.useState(null);
      const chosen=points.find(p=>p.r.runId===focus)||points.at(-1);
      const picker=ordered.length<=4
        ? segment(ordered.map(k=>metricDef(profile,k).label),def.label,label=>{const match=ordered.find(k=>metricDef(profile,k).label===label);if(match)setPicked(match)})
        : h('select',{'aria-label':'选择进展图画指标',value:key,onChange:e=>setPicked(e.target.value)},ordered.map(k=>h('option',{key:k,value:k},metricDef(profile,k).label)));
      const values=points.map(p=>p.v);
      const min=Math.min(...values),max=Math.max(...values);
      const raw=(max-min)||Math.abs(max)||1;
      const steps=[0.001,0.002,0.005,0.01,0.02,0.05,0.1,0.2,0.5,1,2,5,10,20,50,100,200,500,1000];
      const step=steps.find(n=>raw/n<=4)||raw/4;
      let low=Math.floor((min-step*0.6)/step)*step;
      let high=Math.ceil((max+step*0.6)/step)*step;
      if (min>=0&&low<0) low=0;
      if (high<=low) high=low+step;
      const width=Math.max(560,80+44*points.length);
      const plotLeft=62,plotRight=width-16,plotTop=18,plotBottom=148;
      const x=i=>plotLeft+(plotRight-plotLeft)*(points.length===1?.5:i/(points.length-1));
      const y=v=>plotBottom-(plotBottom-plotTop)*(v-low)/(high-low);
      const ticks=Array.from({length:5},(_,i)=>high-(high-low)*i/4);
      const coords=points.map((p,i)=>x(i)+','+y(p.v)).join(' ');
      const bestVal=def.better==='lower'?min:def.better==='higher'?max:null;
      const direction=def.better==='lower'?'越低越好':def.better==='higher'?'越高越好':'';
      const firstV=values[0],lastV=values.at(-1);
      const tickEls=ticks.map(v=>h('g',{key:v},
        h('line',{x1:plotLeft,x2:plotRight,y1:y(v),y2:y(v),stroke:'var(--line)',strokeDasharray:'4 4'}),
        h('text',{x:0,y:y(v)+4},fmtMetric(def,v))));
      const pointEls=points.map((p,i)=>{
        const onPick=()=>inspect(p.x);
        return h('g',{key:p.r.runId,role:'button',tabIndex:0,
          'aria-label':'#'+p.x.id+' '+p.x.name+' '+fmtMetric(def,p.v),
          onMouseEnter:()=>setFocus(p.r.runId),onFocus:()=>setFocus(p.r.runId),
          onClick:onPick,onKeyDown:e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onPick()}}},
          h('circle',{cx:x(i),cy:y(p.v),r:10,fill:'transparent'}),
          h('circle',{cx:x(i),cy:y(p.v),r:chosen===p?6:4.5,stroke:'var(--paper)',strokeWidth:1.6,fill:p.x.verdict==='good'?'var(--brand)':'var(--subtle)'}),
          h('text',{x:x(i),y:166,textAnchor:'middle'},'#'+p.x.id),
          h('text',{className:'rw-value',x:x(i),y:181,textAnchor:'middle'},fmtMetric(def,p.v)));
      });
      const area=h('polygon',{points:coords+' '+x(values.length-1)+','+plotBottom+' '+x(0)+','+plotBottom,fill:'var(--brand)',opacity:.065});
      const lineEl=h('polyline',{points:coords,stroke:'var(--brand)',strokeWidth:2.4,fill:'none',strokeLinejoin:'round'});
      const bestLine=bestVal!=null?h('line',{x1:plotLeft,x2:plotRight,y1:y(bestVal),y2:y(bestVal),stroke:'var(--brand)',strokeDasharray:'5 5',opacity:.7}):null;
      const chartSvg=h('svg',{viewBox:'0 0 '+width+' 186',style:{minWidth:width*1.25},className:'rw-chart','aria-label':(profile.label||'任务')+' · '+def.label+'，按验收顺序排列'},
        tickEls,area,lineEl,bestLine,pointEls);
      const body = !chosen ? hint('暂未记录可比较的'+def.label) : h(React.Fragment, null,
        hint((profile.chart?.note||'按验收顺序排列。')+(direction?' '+def.label+' '+direction+'。':'')),
        h('div',{className:'rw-scrollChart'}, chartSvg),
        rowOf(chosen&&link('#'+chosen.x.id+' '+chosen.x.name+' · '+fmtMetric(def,chosen.v),()=>inspect(chosen.x)),
          points.length>=2&&hint('首 '+fmtMetric(def,firstV)+' → 末 '+fmtMetric(def,lastV)+(bestVal!=null?' · 最优 '+fmtMetric(def,bestVal):''))),
        rowOf(hint('点颜色区分判定（有效/其他）；虚线为最优观测值。'+(bestVal!=null?' '+direction+'。':''))));
      return card(rowOf(heading(title),picker), body);
    }

    function DimensionCards({rows,profile,inspect}){
      const dims=profile.dimensions||[];
      const defs=profile.metrics||[];
      if(!dims.length||!defs.length) return null;
      const groups=dims.map(d=>({...d,metrics:defs.filter(m=>m.dimension===d.id)}))
        .concat(defs.some(m=>!dims.some(d=>d.id===m.dimension))?[{id:'_other',title:'其他指标',hint:'未归类的其他指标',metrics:defs.filter(m=>!dims.some(d=>d.id===m.dimension))}]:[])
        .filter(g=>g.metrics.length);
      if(!groups.length) return null;
      const source={preset:'内置模板',llm:'大模型识别',heuristic:'规则推断',user:'手动配置'}[profile.source]||profile.source||'';
      const dimEls=groups.map(dim=>{
        const metricEls=dim.metrics.map(m=>{
          const stat=statFor(rows,m);
          if(!stat) return h('div',{className:'rw-metric',key:m.key},h('span',{className:'rw-metricLabel'},m.label),h('b',null,'—'),h('span',null,'暂无实测'));
          const shown=fmtMetric(m,stat.latest);
          const delta=stat.delta!=null?signedDelta(m,stat.delta):null;
          const tone=stat.delta!=null?deltaTone(m,stat.delta):'';
          const deltaEl=delta
            ? h('em',{className:'rw-delta '+tone},(tone==='good'?'改善 ':tone==='bad'?'变差 ':'变化 ')+delta)
            : hint('#'+stat.lastRun.id+' · '+stat.count+' 次记录');
          return h('button',{type:'button',className:'rw-metric',key:m.key,title:m.hint||m.key,onClick:()=>inspect(stat.lastRun)},
            h('span',{className:'rw-metricLabel'},m.label),
            h('b',null,shown),
            h('span',null,deltaEl,
              stat.best&&m.better!=='none'&&stat.count>1?hint(' · 最优 '+fmtMetric(m,stat.best.value)):''));
        });
        return h('div',{className:'rw-dim',key:dim.id},
          line(h('h3',null,dim.title),hint(dim.metrics.length+' 项')),
          dim.hint&&h('small',null,dim.hint),
          metricEls);
      });
      return h('section',{className:'rw-dims','aria-label':'任务指标维度'},dimEls);
    }

    function ModelDesignCard({profile,best,inspect,loading,onRefresh,note}){
      const design=profile.modelDesign;
      const stages=design?.stages||[];
      return h('section',{className:'rw-card rw-design','aria-label':'模型设计'},
        rowOf(heading(design?.title||'模型设计'),onRefresh&&link(loading?'识别中…':'重新识别指标',onRefresh)),
        design?.summary&&h('p',{className:'rw-summary'},design.summary),
        stages.length?h('div',{className:'rw-stages'},stages.map((st,i)=>h('div',{className:'rw-stage',key:i},
          h('span',{className:'rw-stageNo'},String(i+1)),
          h('div',null,h('strong',null,st.name),h('p',null,st.detail))))):hint('尚未生成本任务的模型设计说明，可点击「重新识别指标」。'),
        design?.checkpoints?.length>0&&h('ul',{className:'rw-checks'},design.checkpoints.map((c,i)=>h('li',{key:i},c))),
        design?.caution&&hint('提醒 · '+design.caution),
        h('div',{className:'rw-designFoot'},
          best?h(React.Fragment,null,hint('当前最佳候选'),link('#'+best.id+' '+best.name,()=>inspect(best)),
            h('span',null,fmtMetric(metricDef(profile,profile.primary),best.r.metrics?.[profile.primary]))):hint('暂无已通过判定的候选'),
          note&&hint(note),
          profile.warning&&hint('规则回退：'+profile.warning)));
    }

    // Render research notes as text nodes only, including untrusted agent output.
    function inline(text) {
      return text.split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)/g).map((s,i)=>s.startsWith('**')?h('strong',{key:i},s.slice(2,-2)):s.charCodeAt(0)===96?h('code',{key:i},s.slice(1,-1)):s);
    }
    function prose(text) {
      const lines=(text||'暂无记录').split(/\r?\n/),out=[];
      for(let i=0;i<lines.length;i++){
        const s=lines[i].trim();
        if(!s) continue;
        if(s.startsWith('|') && /^\s*\|[\s:|-]+\|/.test(lines[i+1]||'')){
          const rows=[s],key=i;
          i++;
          while(/^\s*\|/.test(lines[i+1]||'')) rows.push(lines[++i].trim());
          out.push(h('div',{className:'rw-table',key},h('table',null,h('tbody',null,rows.map((row,k)=>h('tr',{key:k},row.replace(/^\||\|$/g,'').split('|').map((v,j)=>h(k?'td':'th',{key:j},inline(v.trim())))))))));
        } else out.push(h(/^#+ /.test(s)?'h3':'p',{key:i},inline(s.replace(/^#+ /,'').replace(/^[-*] /,'• '))));
      }
      return h('div',{className:'rw-doc'},out);
    }
    function chapters(text) {
      return (text||'').trim().split(/(?=^## )/m).filter(Boolean).map(part=>{
        const [head,...tail]=part.split('\n');
        return {head:head.replace(/^#+\s*/,''),body:tail.join('\n')};
      });
    }
    function Drawer({close,children}) {
      const ref=React.useRef(null);
      React.useEffect(()=>{
        const dialog=ref.current;
        if(!dialog) return;
        dialog.showModal();
        return ()=>dialog.close();
      },[]);
      return h('dialog',{ref,className:'rw-drawer','aria-label':'科研详情',onCancel:close,onClick:e=>{
        if(e.target===ref.current && e.clientX<ref.current.getBoundingClientRect().left) close();
      }},h('header',null,rowOf(heading('科研详情'),link('关闭 ✕',close))),h('div',{className:'rw-body'},children));
    }



    async function memoryAPI(project,body,signal){
      const response=await fetch('/api/auto-round/memory?project='+encodeURIComponent(project),{
        method:'POST',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const json=await response.json();
      if(!response.ok)throw Error(json.error||'知识库请求失败');
      return json;
    }
    function KnowledgeTools(props){
      const {project,defaultId,button,article,byRun,inspect}=props;
      const [mode,select]=React.useState('知识检索');
      const [data,setData]=React.useState(null);
      const [loading,wait]=React.useState(false);
      const [error,fail]=React.useState('');
      const active=React.useRef(null);
      React.useEffect(()=>()=>active.current?.abort(),[]);
      const run=async(body,done=setData)=>{
        active.current?.abort();
        const c=active.current=new AbortController();
        wait(true);fail('');
        try{const result=await memoryAPI(project,body,c.signal);if(!c.signal.aborted)done(result)}
        catch(e){if(!c.signal.aborted)fail(e.message)}
        finally{if(!c.signal.aborted)wait(false)}
      };
      const switchTo=key=>{
        active.current?.abort();wait(false);fail('');select(key);setData(null);
        const action={'知识图谱':'graph','跨课题迁移':'peers','独立审查':'reviews'}[key];
        if(action)run({action});
      };
      return h('div',null,
        h('div',{className:'rw-tools-nav'},segment(['知识检索','知识图谱','跨课题迁移','独立审查'],mode,switchTo)),
        mode==='知识检索'&&h(ResearchMemory,props),
        error&&h('p',{role:'alert',className:'ar-notice'},error),
        loading&&h('p',{role:'status',className:'ar-notice'},'正在读取并核对课题记录…'),
        data&&mode==='知识图谱'&&h(KnowledgeGraph,{data,defaultId,button,article,byRun,inspect,run}),
        data&&mode==='独立审查'&&h(AuditList,{data,byRun,inspect,run,button,loading}),
        data&&mode==='跨课题迁移'&&h(Transfer,{data,button,run,loading}));
    }

    function KnowledgeGraph({data,defaultId,button,article,byRun,inspect,run}){
      const {nodes,citations}=data;
      const [focus,setFocus]=React.useState(defaultId);
      const [pages,setPages]=React.useState([0,0,0]);
      const [kind,setKind]=React.useState('全部');
      if(!nodes.length)return card(heading('知识图谱'),hint('录入灵感或验收首个实验后即可浏览关联。'));
      const index=new Map(nodes.map(n=>[n.id,n]));
      const current=index.get(focus)||nodes[0], item=byRun.get(current.run);
      const select=id=>{setFocus(id);setPages([0,0,0]);setKind('全部')};
      const label=n=>byRun.get(n.run)?.name?.replace(/^#\d+\s*/,'')||n.title.replace(/^#\d+\s*/,'');
      const toggle=(i,p)=>setPages(pages.map((v,k)=>k===i?p:v));
      const pager=(i,list,size)=>list.length>size&&line(
        button('‹',()=>toggle(i,pages[i]-1),!pages[i]),hint((pages[i]+1)+' / '+Math.ceil(list.length/size)),
        button('›',()=>toggle(i,pages[i]+1),(pages[i]+1)*size>=list.length));
      const sides=[
        nodes.filter(n=>current.refs.includes(n.id)||current.control===n.id),
        nodes.filter(n=>n.refs.includes(current.id)||n.control===current.id)
      ];
      const isControl=(n,i)=>i===0?current.control===n.id:n.control===current.id;
      const visible=sides.map((arr,i)=>arr.sort((a,b)=>Number(isControl(b,i))-Number(isControl(a,i))||
        b.id.localeCompare(a.id,'en',{numeric:true})).slice(pages[i]*4,pages[i]*4+4));
      const y=(j,n)=>50+(j-(n-1)/2)*25;
      const connector=(n,i,j)=>h('path',{key:i+'-'+n.id,fill:'none',vectorEffect:'non-scaling-stroke',
        stroke:isControl(n,i)?'var(--brand)':'var(--subtle)',strokeWidth:isControl(n,i)?2:1.2,
        strokeDasharray:isControl(n,i)?undefined:'4 4',d:i===0?'M27 '+y(j,visible[0].length)+' C33 '+y(j,visible[0].length)+' 31 50 37 50':
          'M63 50 C69 50 67 '+y(j,visible[1].length)+' 73 '+y(j,visible[1].length)});
      const node=(n,i,j)=>{
        const center=i===2,r=byRun.get(n.run);
        return h('button',{key:i+'-'+n.id,type:'button',title:n.title,
          className:'rw-vertex'+(center?' current':''),style:{left:['0%','73%','37%'][i],top:(center?50:y(j,visible[i].length))+'%'},
          onClick:()=>center?(r?inspect(r):detail({id:n.card})):select(n.id)},
          h('span',null,'#'+n.id+' · '+(center?(r?tones[r.verdict]:'灵感'):isControl(n,i)?(i?'以此为对照':'主对照'):'提及')+
            (Number.isFinite(r?.score)?'  '+pct(r.score):'')),h('strong',null,label(n)));
      };
      const kinds={finding:'发现',method:'方法与日志',paper:'文献线索',review:'复盘'};
      const relevance=c=>c.idea===current.id?3:c.title.match(/#(\d+[a-z]?)/i)?.[1]===current.id?2:c.title.includes('#'+current.id)?1:0;
      const evidence=current.evidence.map(id=>citations[id]).filter(c=>kind==='全部'||kinds[c.kind]===kind)
        .sort((a,b)=>relevance(b)-relevance(a));
      const detail=c=>run({action:'citation',id:c.id},v=>article(v.title||'资料已更新',v.body?v.origin+'\n\n'+v.body:'请刷新图谱。'));
      return h('section',{className:'rw-card rw-map'},
        rowOf(heading('知识图谱'),h('select',{'aria-label':'选择中心节点',value:current.id,onChange:e=>select(e.target.value)},
          [...nodes].sort((a,b)=>b.id.localeCompare(a.id,'en',{numeric:true})).map(n=>h('option',{key:n.id,value:n.id},'#'+n.id+' '+label(n).slice(0,40))))),
        hint(nodes.length+' 个实验与灵感节点 · 实线表示评分主对照，虚线表示原文提及。点击两侧节点切换中心。'),
        h('div',{className:'rw-map-scroll'},h('div',{className:'rw-map-inner'},
          rowOf(line(h('b',null,'本项引用 · '+sides[0].length),pager(0,sides[0],4)),line(h('b',null,'引用本项 · '+sides[1].length),pager(1,sides[1],4))),
          h('div',{className:'rw-network'},
            h('svg',{viewBox:'0 0 100 100',preserveAspectRatio:'none','aria-hidden':true},visible.flatMap((a,i)=>a.map((n,j)=>connector(n,i,j)))),
            visible.map((arr,i)=>arr.map((n,j)=>node(n,i,j))),node(current,2,0)))),
        rowOf(heading('关联资料 · '+evidence.length),segment(['全部',...Object.values(kinds)],kind,v=>{setKind(v);toggle(2,0)})),
        evidence.slice(pages[2]*6,pages[2]*6+6).map(c=>h('div',{key:c.id,className:'rw-evidence'},hint(kinds[c.kind]),link(c.title,()=>detail(c)))),
        !evidence.length&&hint('暂无该类资料'),pager(2,evidence,6));
    }

    function Transfer({data,button,run,loading}){
      const available=data.peers.filter(p=>p.incoming);
      const [source,setSource]=React.useState('');
      const [text,setText]=React.useState('');
      const [result,setResult]=React.useState(null);
      const peer=available.find(p=>p.id===source)||available[0];
      const pin=(p,enabled)=>run({action:'pin',peer:p.source,run:p.run,digest:p.digest,enabled});
      const search=()=>{if(peer&&text.trim())run({action:'transfer',peer:peer.id,query:text},setResult)};
      const entry=(p,saved)=>h('article',{key:p.source+p.run},
        rowOf(hint(p.name+' · '+p.run.slice(0,8)+' · '+(p.kind==='negative'?'来源实验未通过':'来源实验')+' · 本课题未验证'),
          button(saved?'取消引用':'引用到后续轮次',()=>pin(p,!saved),loading)),
        h('b',null,p.title),h('div',null,p.excerpt));
      return h('section',{className:'rw-card rw-memory'},
        heading('跨课题知识迁移'),
        h('p',{className:'rw-summary'},'仅共享已验收实验的标题、摘要节选、判定和编号。引用只作为待验证线索，不合并成绩或自动入队。'),
        h('h3',null,'允许以下课题检索本课题'),
        !data.peers.length&&h('div',{className:'ar-notice'},'当前只有一个科研课题。添加第二个课题后，可在这里逐个授权。'),
        data.peers.map(p=>h('div',{className:'rw-evidence',key:p.id},
          h('strong',null,p.name),hint(p.incoming?'对方已向本课题开放':'对方未开放'),
          button(p.outgoing?'停止共享':'允许共享',()=>run({action:'grant',peer:p.id,enabled:!p.outgoing}),loading))),
        hint('停止共享会撤销该方向的后续引用。已生成的轮次快照和对话仍保留。'),
        h('div',{className:'rw-summary'},heading('检索其他课题')),
        !peer?hint('请在来源课题的跨课题迁移页向本课题开放共享。'):
          h('form',{className:'rw-line rw-search',onSubmit:e=>{e.preventDefault();search()}},
            h('select',{'aria-label':'来源课题',value:peer.id,onChange:e=>{setSource(e.target.value);setResult(null)},disabled:loading},
              available.map(p=>h('option',{key:p.id,value:p.id},p.name))),
            h('input',{type:'search',value:text,maxLength:280,placeholder:'检索可迁移的方法或失败经验',onChange:e=>setText(e.target.value)}),
            button('跨课题检索',search,loading||!text.trim(),true)),
        result?.warning&&hint(result.warning),
        result&&!result.hits.length&&hint('未找到相关实验。'),
        result?.hits.map(p=>entry(p,data.pins.some(x=>x.source===p.source&&x.run===p.run))),
        h('div',{className:'rw-summary'},heading('已引用 · '+data.pins.length),hint('每轮最多带入最近引用的 3 条。来源更新后需重新确认。')),
        data.pins.map(p=>entry(p,true)));
    }

    function AuditList({data,byRun,inspect,run,button,loading}){
      const labels={conflict:'不一致',attention:'需留意',limited:'证据不足',match:'复算一致',pending:'待复算'};
      const [filter,setFilter]=React.useState('全部');
      const reports=data.reviews, count=v=>reports.filter(x=>x.status===v).length;
      const order=Object.keys(labels);
      const fmt=(name,x)=>name.endsWith('准确率')?(x*100).toFixed(4)+'%':String(+x.toFixed(5));
      return h('section',{className:'rw-card rw-audits'},
        rowOf(heading('独立科研审查'),button('重新复算全部',()=>run({action:'recheck'}),loading,true)),
        h('p',{className:'rw-summary'},'按已登记的开发集预测或配对表独立复算。数字一致仅代表所列指标吻合，不证明泛化能力、训练过程无泄漏或假设成立。'),
        segment(['全部',...Object.values(labels)],filter,setFilter),
        h('div',{className:'rw-summary'},hint(order.map(v=>labels[v]+' '+count(v)).join('　')+'　共 '+reports.reduce((s,r)=>s+r.checks.length,0)+' 项核对')),
        reports.filter(r=>filter==='全部'||filter===labels[r.status]).sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status)).map(r=>{
          const item=byRun.get(r.run);
          return h('details',{className:'rw-audit',key:r.run+r.at},
            h('summary',null,h('span',{className:'rw-flag '+r.status},labels[r.status]),h('strong',null,'#'+r.idea+' '+(item?.name||r.title||'')),hint(r.checks.length+' 项')),
            r.notes.map((v,i)=>h('p',{key:i},v)),
            r.checks.length>0&&h('div',{className:'rw-table'},h('table',null,h('thead',null,h('tr',null,...['指标','记录','复算','核对'].map(x=>h('th',{key:x},x)))),
              h('tbody',null,r.checks.map(c=>h('tr',{key:c.name},h('td',null,c.name),h('td',null,fmt(c.name,c.reported)),
                h('td',null,fmt(c.name,c.computed)),h('td',null,c.ok?'一致':'有差异')))))),
            r.bySubject&&h('p',null,hint('逐人变化（pp）　'+r.bySubject.map((x,i)=>'A0'+(i+1)+' '+(x>0?'+':'')+x.toFixed(2)).join('　'))),
            r.files.map(f=>h('p',{key:f.path},hint(f.path+' · SHA-256 '+f.sha256))),
            r.split&&h('p',null,hint('Graz T run5 · '+r.split)),
            rowOf(hint(r.at?dateOf(r.at):''),item&&link('查看原实验',()=>inspect(item))));
        }));
    }

    function ResearchMemory({project,initial,inspect,byRun,article,button}) {
      const kinds={'':'全部',experiment:'实验',negative:'未通过',idea:'灵感',finding:'发现',method:'方法与日志',paper:'文献线索',review:'复盘',protocol:'协议'};
      const [text,setText]=React.useState(initial);
      const [params,setParams]=React.useState({query:initial,kind:'',page:0,lexical:false});
      const [data,setData]=React.useState(null);
      const [loading,setLoading]=React.useState(true);
      const [error,setError]=React.useState('');
      React.useEffect(()=>{
        const abort=new AbortController();
        setLoading(true);setError('');
        fetch('/api/auto-round/memory?project='+encodeURIComponent(project),{method:'POST',signal:abort.signal,
          headers:{'Content-Type':'application/json'},body:JSON.stringify(params)})
          .then(async response=>{const json=await response.json();if(!response.ok)throw Error(json.error||'检索失败');
            if(!abort.signal.aborted)setData(json)})
          .catch(e=>{if(!abort.signal.aborted)setError(e.message)})
          .finally(()=>{if(!abort.signal.aborted)setLoading(false)});
        return ()=>abort.abort();
      },[project,params]);
      const search=(query,kind=params.kind)=>{setText(query);setParams({...params,query:query.trim(),kind,page:0})};
      const modes=['混合检索','仅全文'];
      const compact=s=>s.replace(/\*\*|\x60/g,'').replace(/^[\s*-]+/,'').replace(/runId\s+[a-f0-9-]{8,}[，,、]?/gi,'');
      const preview=c=>{
        const raw=compact(c.excerpt||c.body.slice(0,260));
        const excerpt=c.kind==='idea'?raw.replace(/^\|[^|]+\|[^|]+\|/,'').replace(/\s*\|\s*/g,' '):raw;
        const q=params.query, at=q?excerpt.toLowerCase().indexOf(q.toLowerCase()):-1;
        return at<0?excerpt:h(React.Fragment,null,excerpt.slice(0,at),h('mark',null,excerpt.slice(at,at+q.length)),excerpt.slice(at+q.length));
      };
      return h('section',{className:'rw-card rw-memory'},
        rowOf(heading('科研知识库'),segment(modes,modes[+params.lexical],v=>setParams({...params,lexical:v===modes[1],page:0}))),
        h('form',{className:'rw-line rw-search',onSubmit:e=>{e.preventDefault();search(text)}},
          h('input',{type:'search',maxLength:280,value:text,'aria-label':'检索科研知识',placeholder:'输入研究问题、关键词或实验编号，例如 #49',onChange:e=>setText(e.target.value)}),
          button('检索',()=>search(text),loading,true),params.query&&link('清空',()=>search('',''))),
        h('div',{className:'rw-tabs'},Object.entries(kinds).map(([key,label])=>
          h('button',{key,type:'button','aria-pressed':params.kind===key,onClick:()=>search(text,key)},
            label+(data?' '+(data.counts[key||'all']||0):'')))),
        h('div',{className:'rw-summary',role:'status'},error||hint(loading?'正在检索本课题记录…':
          data.warning||((data.mode==='hybrid'?'本地语义 + 全文 · '+data.vectors+' 个向量片段':data.mode==='lexical'?'全文与编号匹配':'按类别浏览本课题记录')+
          ' · '+data.total+' 条'+(params.query?' · 按相关性排序，请核对原始证据':'')))),
        !loading&&!error&&data&&h(React.Fragment,null,
          data.hits.map(c=>{
            const item=byRun.get(c.run);
            return h('article',{key:c.id},
              line(h('span',{className:'rw-kind '+c.kind},kinds[c.kind]),hint(c.origin),
                Number.isFinite(item?.score)&&hint('准确率 '+pct(item.score)),Number.isFinite(item?.delta)&&hint('主对比 '+pp(item.delta))),
              link(compact(c.title).replace(/（[，、]/g,'（'),()=>item?inspect(item):article(c.title,c.origin+'\n\n'+c.body)),
              h('p',null,preview(c)),
              line(item&&link('查看实验与产物',()=>inspect(item)),
                c.idea&&link('关联 #'+c.idea,()=>search('#'+c.idea,'')),
                c.refs.length>0&&hint('提及'),...c.refs.map(id=>h('button',{type:'button',key:id,className:'rw-link',onClick:()=>search('#'+id,'')},'#'+id)),
                link('查找相似记录',()=>search(c.title.replace(/^#\d+\s*/,''),''))));
          }),
          data.total>12&&rowOf(button('上一页',()=>setParams({...params,page:data.page-1}),!data.page),
            hint((data.page+1)+' / '+Math.ceil(data.total/12)),
            button('下一页',()=>setParams({...params,page:data.page+1}),(data.page+1)*12>=data.total))));
    }

    function ExperimentMetrics({r,profile,isEEG}){
      const metrics=r.metrics||{};
      const defs=profile?.metrics||[];
      const legacyFormat=(k,v)=>{
        if (typeof v==='boolean') return v?'是':'否';
        if (typeof v!=='number') return String(v);
        if (/(accuracy|_acc)$/.test(k)) return pct(v);
        if (/(^pp_|_pp\b|_pp_)/.test(k)) return v.toFixed(2)+' pp';
        return Number.isInteger(v)?String(v):v.toFixed(4);
      };
      const fmt=(def,v)=>isEEG?legacyFormat(def.key,v):fmtMetric(def,v);
      const known=new Set(defs.map(m=>m.key));
      const groups=[];
      if (isEEG||!defs.length){
        groups.push({title:null,items:Object.keys(metrics).map(k=>metricDef(profile,k))});
      } else {
        for (const dim of (profile.dimensions||[])){
          const items=defs.filter(m=>m.dimension===dim.id && Object.prototype.hasOwnProperty.call(metrics,m.key));
          if (items.length) groups.push({title:dim.title,items});
        }
        const rest=defs.filter(m=>(!profile.dimensions||!profile.dimensions.some(d=>d.id===m.dimension)) && Object.prototype.hasOwnProperty.call(metrics,m.key));
        if (rest.length) groups.push({title:null,items:rest});
        const extra=Object.keys(metrics).filter(k=>!known.has(k));
        if (extra.length) groups.push({title:'其他记录',items:extra.map(k=>metricDef(profile,k))});
      }
      return h(React.Fragment,null,heading('实验指标'),
        groups.map((group,gi)=>h('div',{key:gi,className:'rw-metricGroup'},
          group.title&&h('h4',null,group.title),
          h('table',null,h('tbody',null,group.items.map(m=>{
            const has=Object.prototype.hasOwnProperty.call(metrics,m.key);
            const v=metrics[m.key];
            return h('tr',{key:m.key,title:m.hint||m.label},
              h('td',null,m.label||m.key,h('small',null,' '+m.key)),
              h('td',{title:String(v)},has?fmt(m,v):'—'));
          }))))),
        h('details',{className:'ar-labNote'},h('summary',null,'原始数值'),h('code',null,JSON.stringify(metrics,null,2))));
    }

    function LabDetail({ state, project, onBack, onEdit, toggle, recheck, open, resume, busy, error, reload }) {
      const [tab, setTab] = React.useState('科研概览');
      const lab = state.lab;
      const displayName = lab.name ?? project.name;
      const running = state.chainActive;
      const row = state.tasks[state.cursor];
      const pending = lab.ideas.filter(i => i.pending);
      const experiments = lab.results.filter(r => r.phase === 'experiment');
      const groups = groupExperiments(experiments, lab.ideas, lab.outcomes);
      const verdictCard = (label, items, accent) => h('details', { style:{'--accent':accent} },
        h('summary', null, h('strong', null, items.length), label),
        !items.length && h('div', {className:'ar-log ar-summary'}, '暂无记录'),
        items.map(({r, decision}) => h('article', {className:'ar-log', key:r.runId},
          h('div', {className:'ar-logTitle'}, h('strong', null, (r.ideaId != null ? '#' + r.ideaId + ' · ' : '') + r.title),
            r.sessionId && button('打开关联对话', () => open(r.sessionId))),
          h('div', {className:'ar-summary'}, decision.replace(/^done[（(](.*)[）)]$/i, '$1')),
          r.summary && h('details', null, h('summary', null, '实验摘要'), h('div', {className:'ar-labText'}, r.summary)))));
      const last = lab.results.at(-1);
      const button = (text, click, disabled, primary = false) => h('button', {
        type: 'button', disabled, className: 'ar-btn ' + (primary ? 'ar-btnPrimary' : 'ar-btnOutline'), onClick: click
      }, text);
      const [query,setQuery]=React.useState('');
      const [filter,setFilter]=React.useState('');
      const [drawer,setDrawer]=React.useState(null);
      const [mode,setMode]=React.useState('单模型');
      const [profileBusy,setProfileBusy]=React.useState(false);
      const [profileNote,setProfileNote]=React.useState('');
      const [library,setLibrary]=React.useState({});
      const [chapter,setChapter]=React.useState('发现');
      const [copied,setCopied]=React.useState(false);
      const [libraryError,setLibraryError]=React.useState('');
      React.useEffect(()=>{
        if(!lab.id) return;
        const controller=new AbortController();
        fetch('/api/auto-round/library?project='+encodeURIComponent(project.id),{signal:controller.signal})
          .then(r=>{if(!r.ok) throw Error('资料库暂不可用');return r.json()})
          .then(v=>{if(!controller.signal.aborted){setLibrary(v);setLibraryError('')}})
          .catch(()=>{if(!controller.signal.aborted)setLibraryError('资料库加载失败，当前显示面板缓存。')});
        return ()=>controller.abort();
      },[project.id,lab.id,last?.runId,lab.best,lab.findings,lab.log,lab.summary,lab.ideas.map(i=>i.id+i.status).join()]);
      const tabs=['科研概览','执行历史','灵感库','实验中心','科研发现','任务设置','模型库','科研助手','知识库'];
      const go=(i,f='')=>{setTab(tabs[i]);setQuery('');setFilter(f);setDrawer(null);setCopied(false)};
      const docs=library.docs||{};
      const profile=profileFor(lab);
      const isEEG=profile.kind==='eeg';
      const refreshProfile=async()=>{
        if(profileBusy) return;
        setProfileBusy(true);setProfileNote('');
        try{
          const response=await fetch('/api/auto-round/profile?project='+encodeURIComponent(project.id),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})});
          const data=await response.json().catch(()=>({}));
          if(!response.ok) throw new Error(data.error||'指标识别失败');
          setProfileNote(data.warning?'已改用规则推断：'+data.warning:'已按当前任务重新识别指标');
          await reload?.();
        }catch(e){ setProfileNote(e.message||String(e)); }
        finally{ setProfileBusy(false); }
      };
      const verdicts=new Map(Object.entries(groups).flatMap(([k,list])=>list.map(({r})=>[r.runId,k])));
      const rows=experiments.map(r=>describeRun(r,isEEG,verdicts.get(r.runId)||'unknown',lab.scores?.[r.runId]));
      const latest=[...rows].reverse();
      const byId=new Map(latest.map(x=>[x.id,x]).reverse());
      const activeId=String(lab.activeIdeaId??row?.ideaId??state.history?.find(x=>x.ideaId!=null&&x.sessionId===row?.sessionId)?.ideaId??'');
      const ideasById=new Map((library.ideas||[]).map(i=>[i.id,i]));
      for(const idea of lab.ideas) ideasById.set(idea.id,{...ideasById.get(idea.id),...idea});
      const ideas=[...ideasById.values()].map(i=>{
        const item=byId.get(i.id);
        const stage=i.id===activeId?(running?'running':'waiting'):i.pending?'pending':item?.verdict||(i.position<0||i.done?'past':'unknown');
        return {...i,stage,item};
      }).sort((a,b)=>b.id.localeCompare(a.id,'en',{numeric:true}));
      const primaryDef=profile.primary?metricDef(profile,profile.primary):null;
      const best=isEEG
        ? latest.filter(x=>x.verdict==='good' && Number.isFinite(x.single)).sort((a,b)=>b.single-a.single)[0]
        : latest.filter(x=>x.verdict==='good' && (!primaryDef || typeof x.r.metrics?.[primaryDef.key]==='number')).sort((a,b)=>{
            if(!primaryDef) return 0;
            const av=a.r.metrics?.[primaryDef.key]??(primaryDef.better==='lower'?Infinity:-Infinity);
            const bv=b.r.metrics?.[primaryDef.key]??(primaryDef.better==='lower'?Infinity:-Infinity);
            return primaryDef.better==='lower'?av-bv:bv-av;
          })[0];
      const bestDoc=docs['BEST_MODEL.md']||lab.best;
      const knowledge={'发现':docs['FINDINGS.md']||lab.findings,'阶段总结':docs['RESEARCH_SUMMARY.md']||lab.summary,
        '实验日志':docs['EXPERIMENT_LOG.md']||lab.log,'实验协议':docs['EXPERIMENT_PROTOCOL.md'],'最佳模型':bestDoc};
      const findings=chapters(knowledge['发现']).reverse();
      const inspect=item=>setDrawer({item});
      const showIdea=i=>setDrawer({idea:i,item:i.item});
      const article=(title,text)=>setDrawer({title,text});
      const search=(placeholder,options)=>h('div',{className:'rw-line rw-search'},
        h('input',{type:'search','aria-label':placeholder,placeholder,value:query,onChange:e=>setQuery(e.target.value)}),
        options && h('select',{'aria-label':'筛选',value:filter,onChange:e=>setFilter(e.target.value)},
          h('option',{value:''},'全部'),Object.entries(options).map(([v,label])=>h('option',{key:v,value:v},label))));
      const empty=()=>h('p',{className:'ar-summary'},'暂无匹配记录');
      const openRecord=r=>r.sessionId && button('打开关联对话',()=>open(r.sessionId));
      const numericKeys=(isEEG?[]:(profile.metrics||[]).filter(m=>m.unit!=='bool').map(m=>m.key))
        .filter(k=>latest.some(x=>Number.isFinite(x.r.metrics?.[k])));
      if(!isEEG && !numericKeys.length){
        for(const x of latest) for(const [k,v] of Object.entries(x.r.metrics||{})) if(typeof v==='number'&&Number.isFinite(v)&&!numericKeys.includes(k)) numericKeys.push(k);
      }
      const table=(items,mini=false)=>{
        const columnKeys=(isEEG?[]:[profile.primary,...numericKeys].filter((k,i,a)=>k&&numericKeys.includes(k)&&a.indexOf(k)===i)).slice(0,mini?1:2);
        return !items.length?empty():h('div',{className:'rw-table'},h('table',null,
        isEEG
          ? h(React.Fragment,null,
            h('thead',null,h('tr',null,['实验',...mini?[]:['准确率','改善人数'],'主对比','判定'].map(t=>h('th',{key:t},t)))),
            h('tbody',null,items.map(x=>h('tr',{key:x.r.runId,onClick:()=>inspect(x),style:{cursor:'pointer'}},
              h('td',null,h('button',{type:'button',title:x.r.title},h('span',null,'#'+x.id+'  '+x.name)),!mini&&hint(dateOf(x.r.endedAt))),
              !mini&&h('td',null,pct(x.score)),!mini&&h('td',null,Number.isFinite(x.improved)?x.improved+'/9':'—'),
              h('td',null,pp(x.delta)),h('td',null,pill(tones[x.verdict],x.verdict))))))
          : h(React.Fragment,null,
            h('thead',null,h('tr',null,['实验',...columnKeys.map(k=>metricDef(profile,k).label),'判定'].map((t,i)=>h('th',{key:t+i},t)))),
            h('tbody',null,items.map(x=>h('tr',{key:x.r.runId,onClick:()=>inspect(x),style:{cursor:'pointer'}},
              h('td',null,h('button',{type:'button',title:x.r.title},h('span',null,'#'+x.id+'  '+x.name)),!mini&&hint(dateOf(x.r.endedAt))),
              columnKeys.map(k=>h('td',{key:k},fmtMetric(metricDef(profile,k),x.r.metrics?.[k]))),
              h('td',null,pill(tones[x.verdict],x.verdict))))))));};
      const ratio=groups.good.length+groups.bad.length;
      const rate=ratio?groups.good.length/ratio:0;
      const detail=()=>{
        const item=drawer.item, r=item?.r, i=drawer.idea||ideas.find(v=>v.id===item?.id);
        return h(Drawer,{close:()=>setDrawer(null)},
          heading(drawer.title||(i?'#'+i.id+' · '+i.title:r?.title)),
          drawer.text && prose(drawer.text),
          i && line(pill(tones[i.stage],i.stage),hint(i.status)),
          r && h(React.Fragment,null,h('h3',null,r.title),hint([dateOf(r.endedAt),r.model].filter(Boolean).join(' · ')),
            h('h3',null,'实验结论'),prose(r.summary),line(openRecord(r),
              link('查找相关研究',()=>{go(8);setQuery(r.title)}))),
          i?.detail && h('details',{className:'ar-labNote',open:!r},h('summary',null,'研究假设与验收标准'),prose(i.detail.replace(/^\s*\|[^|]*\|[^|]*\|/,'').replace(/\|\s*$/,'').replace(/ \| /g,'\n'))),
          r && h(React.Fragment,null,
            h(ExperimentMetrics,{r,profile,isEEG}),
            h('details',{className:'ar-labNote'},h('summary',null,'实验产物 · '+(r.artifacts||[]).length),(r.artifacts||[]).map((f,j)=>h('p',{key:j},h('code',null,f))))));
      };
      const stats=[['累计阶段',lab.results.length,1],['完成实验',rows.length,3],['有效灵感',groups.good.length,2,'good'],['无效灵感',groups.bad.length,2,'bad'],['待验证灵感',pending.length,2,'pending']];
      const showNotes=(parts)=>h('div',{className:'rw-doc'},parts.length?parts.map((p,j)=>h('details',{key:p.head+j},
        h('summary',null,inline(p.head)),prose(p.body||p.head))):empty());
      const status=running?(state.paused?'本轮结束后暂停':'执行中'):lab.blocked?'实验受阻':row&&lab.recheckId?'待验收':state.problem?'需处理':lab.results.length?'已暂停':'待启动';
      let view;
      if(tab===tabs[0]){
        const statsBar=h('div',{className:'rw-stats'},stats.map(([label,n,to,f])=>h('button',{key:label,className:f||'',onClick:()=>go(to,f)},hint(label),h('b',null,n))));
        const recentCard=card(rowOf(heading('最近实验'),link('全部实验 →',()=>go(3))),table(latest.slice(0,5),true),
          last&&last.phase!=='experiment'&&link('最近阶段 · '+last.title,()=>setDrawer({item:{r:last}})));
        const verdictsCard=card(rowOf(heading(isEEG?'灵感有效率':'实验有效率'),hint('按编号去重')),
          h('div',{className:'rw-ring',style:{background:ratio?'conic-gradient(var(--brand) '+rate*360+'deg, var(--chart-neutral) 0)':'var(--soft)'}},
            h('div',null,h('b',null,ratio?(100*rate).toFixed(1)+'%':'—'),hint('已判定 '+ratio+' 条'))),
          h('div',{className:'ar-verdicts'},verdictCard('有效灵感',groups.good,'var(--brand)'),verdictCard('无效灵感',groups.bad,'var(--chart-neutral)'),
            groups.unknown.length>0&&verdictCard('未明确判定',groups.unknown,'currentColor')),
          hint('有效含保留候选，未验收项目不计入。'));
        const findingsCard=card(rowOf(heading('最新科研发现'),link('知识库 →',()=>go(8))),showNotes(findings.slice(0,2)));
        const goalBlock=h('details',{className:'ar-labNote'},h('summary',null,'长期科研目标'),prose(lab.goal));
        if(isEEG){
          view=h('div',null,statsBar,
            h('div',{className:'rw-grid'},
              h(Trend,{rows,inspect,mode,setMode}),
              h('section',{className:'rw-card rw-hero'},
                rowOf(heading(best?'单模型最佳候选':'模型记录'),link('模型库 →',()=>go(6))),
                best?h(React.Fragment,null,
                  h('div',{className:'rw-result'},hint('开发集平均准确率'),
                    h('b',{className:'rw-score'},pct(best.single)),
                    Number.isFinite(best.delta)&&h('span',null,'较主对照 '+pp(best.delta))),
                  h('div',{className:'rw-details'},
                    rowOf(hint('候选模型'),link('#'+best.id+' · '+best.name,()=>inspect(best))),
                    rowOf(hint('开发集'),h('span',null,'Graz T · run5')),
                    rowOf(hint('评估范围'),h('span',null,'9 人 × 3 个随机种子')),
                    rowOf(hint('开发验证'),pill('已通过','good'))))
                  :hint(chapters(bestDoc)[1]?.head||'以最佳模型记录为准'),
                h('footer',{className:'rw-row'},best&&hint('外部验证结果另计'),
                  link('查看模型记录',()=>article('最佳模型记录',bestDoc))))),
            h('div',{className:'rw-grid'},recentCard,verdictsCard),findingsCard,goalBlock);
        } else {
          view=h('div',null,statsBar,
            h(DimensionCards,{rows,profile,inspect}),
            h('div',{className:'rw-grid'},
              h(ProgressChart,{rows,profile,inspect}),
              h(ModelDesignCard,{profile,best,inspect,loading:profileBusy,onRefresh:refreshProfile,note:profileNote})),
            h('div',{className:'rw-grid'},recentCard,verdictsCard),findingsCard,goalBlock);
        }
      }
      if(tab===tabs[1]) view=card(rowOf(heading('执行历史'),hint('共 '+state.history.length+' 次投递')),
        search('搜索标题、原因或提示词'),h(History,{entries:state.history.filter(x=>matchText([x.title,x.reason,x.prompt,x.ideaId].join(' '),query)),open}));
      if(tab===tabs[2]){
        const pool=ideas.filter(i=>(!filter||i.stage===filter)&&matchText('#'+i.id+' '+i.title+' '+i.status+' '+(i.detail||''),query));
        const lanes=[['待验证',['pending']],['进行中与待验收',['running','waiting']],['有效灵感',['good']],['无效灵感',['bad']],['其他记录',['unknown','past']]];
        view=h('div',null,rowOf(heading('灵感库 · '+pool.length),hint('已验收的实验按最新判定归类，旧清单单独保留。')),
          search('搜索编号、研究方向或假设',tones),
          !pool.length?empty():h('div',{className:'rw-board'},lanes.map(([title,keys])=>{
            const list=pool.filter(i=>keys.includes(i.stage));
            if(keys.includes("pending")) list.sort((a,b)=>pending.findIndex(i=>i.id===a.id)-pending.findIndex(i=>i.id===b.id));
            if(!list.length) return null;
            return h('section',{className:'rw-col',key:title},rowOf(heading(title),hint(list.length+' 条')),
              list.map(i=>h('button',{className:'rw-tile',key:i.id,onClick:()=>showIdea(i)},
                rowOf(hint('#'+i.id),pill(tones[i.stage],i.stage)),h('p',null,i.title),isEEG&&hint(topic(i.title)))));
          })),hint('按 BACKLOG.md 优先级验证，未标优先级时按编号排序，队列耗尽后先总结再探索。'));
      }
      if(tab===tabs[3]){
        const list=latest.filter(x=>(!filter||filter===x.verdict)&&matchText('#'+x.id+' '+x.name+' '+x.r.title+' '+x.r.summary,query));
        view=card(rowOf(heading('实验中心 · '+list.length),link('实验日志 →',()=>{setChapter('实验日志');go(4)})),
          search('搜索实验、编号或结论',{good:'有效',bad:'无效',unknown:'未判定'}),table(list),
          hint(isEEG?'主对比以百分点（pp）表示。不同实验的对照可能不同，未识别的指标请打开详情查看。':(profile.chart?.note||'数值指标按任务维度展示；不同实验口径不同时以详情为准。')));
      }
      if(tab===tabs[8]) view=h(KnowledgeTools,{key:project.id+'-'+query,project:project.id,initial:query,inspect,defaultId:best?.id||latest[0]?.id,
        byRun:new Map(rows.map(x=>[x.r.runId,x])),article,button});
      if(tab===tabs[4]){
        const parts=chapters(knowledge[chapter]);
        if(chapter!=='最佳模型'&&chapter!=='实验协议') parts.reverse();
        const classify=isEEG?topic:()=>'其他';
        const filtered=parts.filter(p=>matchText(p.head+' '+p.body,query)&&(!filter||classify(p.head)===filter));
        view=card(segment(Object.keys(knowledge),chapter,v=>{setChapter(v);setFilter('');setQuery('')}),
          search('全文搜索 · 按标题关键词分类',Object.fromEntries(parts.map(p=>[classify(p.head),classify(p.head)]))),
          hint(filtered.length+' 个章节'),showNotes(filtered));
      }

      if (tab === tabs[5]) {
        const field = (name,value) => h('div',null,h('dt',null,name),h('dd',null,value));
        const more = (name,text) => h('details',null,h('summary',null,name),
          h('div',{className:'ar-labText'},text || '暂无记录'));
        const profileSource={preset:'内置模板',llm:'大模型识别',heuristic:'规则推断',user:'手动配置'}[profile.source]||profile.source||'—';
        view = h('section',{className:'rw-card rw-config'},
          rowOf(hint(running||lab.live||lab.waiting ? '本轮运行中，提示词只读。结束后暂停自动接续即可编辑。' : state.paused ? '修改从下一次投递生效，不影响历史记录。' : '请先选择「本轮后暂停」再编辑。'),
            button('编辑科研设置',onEdit,busy || !state.paused),
            button(profileBusy?'识别中…':'重新识别展示指标',refreshProfile,profileBusy)),
          profileNote&&hint(profileNote),
          h('dl',null,
            field('指标展示画像',profileSource+' · '+profile.label+' · '+(profile.metrics?.length||0)+' 项指标 / '+(profile.dimensions?.length||0)+' 个维度'),
            field('科研记忆目录',lab.memory === '.' ? '工作区根目录' : lab.memory + '/'),
            field('新建会话权限',permissionLabel(lab.permission)),
            field('模型与推理强度',lab.modelSelection ? [lab.modelSelection.provider,lab.modelSelection.model,
              lab.modelSelection.reasoningEffort ?? '模型默认强度'].join(' · ') : '跟随 DSH 默认模型'),
            field('智能体团队',lab.teamEnabled == null ? '跟随 DSH 默认设置' : lab.teamEnabled ? '已启用' : '已关闭')),
          profile.summary&&more('任务类型与评价口径',profile.summary),
          more('长期科研目标',lab.goal),
          more('通用科研提示词',lab.prompt),
          more('每轮完整主提示词（含运行约定）',lab.effectivePrompt),
          lab.promptTemplates ? h(React.Fragment,null,
            more('验收补正提示词（{{reason}} 代表当次验收原因）',lab.promptTemplates.correction),
            more('原对话续写提示词',lab.promptTemplates.continuation))
            : hint('当前后端未提供可编辑模板，请重启 DSH 加载新版插件。'),
          more('验收规则','DSH 回合正常结束，训练进程已退出，完成标记与本轮一致，检查产物及科研记录。'));
      }
      if(tab===tabs[6]){
        if(isEEG){
          const families=[
            ['EA + Topo4 · #34',[34,35,36,39,40]],['SupCon · #38a',[38,41,42,43,44,45,49,50]],
            ['种子集成 · #45',[46,48]]
          ];
          const node=(id,label)=>byId.has(id)?link(label,()=>inspect(byId.get(id))):hint(label);
          view=h('div',null,card(rowOf(heading('模型库'),link('完整记录 →',()=>article('最佳模型记录',bestDoc))),
            h('div',{className:'ar-labNote'},heading('模型演化 · 单模型路线'),
              line('MS-Power','→','Topo4','→',node('34','#34 EA'),'→',node('38','#38a SupCon')),
              h('div',{className:'rw-branch'},line('分类头',node('49','#49 分层解码')),line('推理方式',node('45','#45 三种子集成')))),
            hint('模型配置与适用范围以登记记录为准。'),showNotes(chapters(bestDoc).filter(p=>p.body.trim()))),
            h('div',{className:'rw-grid'},families.map(([name,ids])=>{
              const list=ids.map(id=>byId.get(String(id))).filter(Boolean);
              return list.length?h('section',{className:'rw-card',key:name},heading(name),hint('基座与相关消融 · 含推理实验'),
                h('div',{className:'rw-branch'},list.map(x=>h('button',{key:x.id,className:'rw-tile',onClick:()=>inspect(x)},
                  rowOf('#'+x.id+' '+x.name,pill(tones[x.verdict],x.verdict)))))):null;
            })),card(heading('模型与实验索引'),search('搜索模型名、权重或文件路径'),
              table(latest.filter(x=>matchText([x.name,x.r.model,...x.r.artifacts||[]].join(' '),query)))));
        } else {
          view=h('div',null,
            h(ModelDesignCard,{profile,best,inspect,loading:profileBusy,onRefresh:refreshProfile,note:profileNote}),
            card(rowOf(heading('模型记录 · '+latest.length),link('最佳模型记录 →',()=>article('最佳模型记录',bestDoc))),
              search('搜索模型名、产物或说明'),
              table(latest.filter(x=>matchText([x.name,x.r.model,x.r.title,x.r.summary,...x.r.artifacts||[]].join(' '),query)))),
            (profile.metrics?.length>0)&&card(heading('指标口径说明'),
              h('div',{className:'rw-table'},h('table',null,
                h('thead',null,h('tr',null,['指标','键','单位','方向','口径'].map(t=>h('th',{key:t},t)))),
                h('tbody',null,profile.metrics.map(m=>h('tr',{key:m.key},
                  h('td',null,m.label),h('td',null,h('code',null,m.key)),h('td',null,m.unit),
                  h('td',null,m.better==='lower'?'越低越好':m.better==='higher'?'越高越好':'—'),
                  h('td',{style:{whiteSpace:'normal',minWidth:'160px'}},m.hint||'—'))))))),
            bestDoc&&h('details',{className:'ar-labNote'},h('summary',null,'最佳模型记录原文'),prose(bestDoc)));
        }
      }
      if(tab===tabs[7]){
        const recent=latest.filter(x=>Date.now()-Date.parse(x.r.endedAt)<7*86400000 && Date.now()>=Date.parse(x.r.endedAt));
        const blocked=state.problem||lab.waiting||running;
        const next=blocked?(state.problem||'等待当前轮次结束，再检查验收结果。'):pending.length?'下一条待验证 · #'+pending[0].id+' '+pending[0].title:'队列已空，先复盘有效结果和失败原因。';
        const briefMetric=x=>isEEG?'主对比 '+pp(x.delta):(primaryDef&&x.r.metrics?.[primaryDef.key]!=null?primaryDef.label+' '+fmtMetric(primaryDef,x.r.metrics[primaryDef.key]):'');
        const report=['近七天科研简报 · '+displayName,'已验收实验 '+recent.length+' 项',...recent.map(x=>dateOf(x.r.endedAt)+'  #'+x.id+' '+x.name+' · '+tones[x.verdict]+(briefMetric(x)?' · '+briefMetric(x):'')), '当前进度 · '+next].join('\n');
        const prompt=['科研目标',lab.goal,'当前进度',next,'请核对已有清单和实验日志，从以下记录提炼三项不重复、可证伪的研究假设。逐项写出唯一变量、对照组、数据边界和停止条件。仅给出草案，不启动训练。',...latest.slice(0,6).map(x=>'#'+x.id+' '+x.r.title+' · '+tones[x.verdict]+' · '+x.r.summary)].join('\n');
        const constraints=[
          '当前进度 · '+next,
          '待验证 '+pending.length+' 项，已判定 '+ratio+' 项，未明确判定 '+groups.unknown.length+' 项。',
          isEEG?(best?'当前单模型候选 #'+best.id+'，开发准确率 '+pct(best.single)+'。开发结果不能替代外部确认。':'暂无可比较的已通过单模型记录。'):(best&&primaryDef?'当前最佳候选 #'+best.id+'，'+primaryDef.label+' '+fmtMetric(primaryDef,best.r.metrics?.[primaryDef.key])+'。':'暂无可比较的已通过候选。'),
          ...groups.bad.slice(0,3).map(({r,decision})=>'#'+r.ideaId+' '+r.title+'\n'+(decision||'主判定未通过'))
        ].join('\n\n');
        const drafts={'近七天简报':report,'瓶颈分析':constraints,'选题提示词':prompt};
        if(isEEG && best) drafts['灵感草案']=[
          '下列假设尚未去重或入队，需先核对已有证伪记录及数据可用性。',
          '1. 分层误差定位\n固定 #'+best.id+' 的权重，逐人分解组间错误与组内错误，和匹配的平坦头比较。若组间改善完全由组内损失抵消，停止扩展层次结构。',
          '2. 预警的类别公平性\n在相同暂缓比例下比较分歧预警与置信度预警的逐类覆盖率。如果总体错误率下降但某一类覆盖率持续降低，暂缓交互部署。',
          '3. 新会话复验\n等新的独立会话到位后，冻结候选和主对照，预登记逐人配对增量与召回门槛。未过线则不晋级，不复用已封存的确认数据。'
        ].join('\n\n');
        const draft=drafts[filter]||report;
        view=h('div',null,card(rowOf(heading('下一步建议'),pill('根据项目记录整理')),prose(next),
          line(link('查看灵感库',()=>go(2)),link('查看实验中心',()=>go(3)),row?.sessionId&&link('打开关联对话',()=>open(row.sessionId)))),
          h('section',{className:'ar-labNote'},rowOf(segment(Object.keys(drafts),filter||'近七天简报',v=>{setFilter(v);setCopied(false)}),
            button(copied||'复制文本',async()=>{try{await navigator.clipboard.writeText(draft);setCopied('已复制')}catch{setCopied('请选中文本复制')}})),
          h('div',{className:'rw-copy'},draft),hint('本地生成草稿，不发送消息、不写入队列。')));
      }
      return h('div',{className:'ar-page rw'},h('style',null,css),
        h('div',{className:'ar-scroll'},h('div',{className:'ar-content'},
          line(link('‹ 返回大任务列表',onBack),hint('/  '+(state.workspace||'自主科研'))),
          h('div',{className:'rw-top'},line(h('h1',null,displayName),pill(status,state.problem?'bad':running?'good':'pending'),
            !row&&hint(running?'第 '+(lab.results.length+1)+' 轮':lab.stage)),
            button(!state.paused?'本轮后暂停':running?'恢复自动接续':row?'复验并继续':'启动科研',toggle,busy,true)),
          row?.title ? h('div',{className:'ar-notice'},(running?'本轮任务 · ':'待接续 · ')+row.title)
            : pending.length>0 && h('div',{className:'ar-notice'},'下一轮验证 #'+pending[0].id+' '+pending[0].title),
          lab.autoContinues>0&&h('p',{role:'status'},'已在原对话自动续写 '+lab.autoContinues+' 次。'),
          lab.correcting&&h('p',{role:'status'},'正在原对话补正验收记录。通过后按当前设置接续下一轮。'),
          lab.waiting&&h('p',{className:'ar-notice',role:'status'},'等待训练完成。后台作业通知原对话后会继续验收，无需重试。'),
          lab.live&&h('div',{className:'ar-notice'},[lab.live.title||'训练中',lab.live.pids.length&&'已登记 PID '+lab.live.pids.join('、')].filter(Boolean).join(' · ')),
          (error||state.problem||lab.recheckId||row?.sessionId)&&h('div',{className:'ar-notice'+(error||state.problem?' rw-alert':'')},
            h('div',null,(error||state.problem)&&h('p',{role:'alert'},(activeId?'#'+activeId+' · ':'')+(error||state.problem)),
              lab.blocked?hint('本轮提交了 blocked。请先核对日志和已完成作业，处理原因后再重试本轮。'):lab.recheckId&&hint('重新验收仅检查现有记录，完成后保持暂停。')),
            row?.sessionId&&link('打开关联对话',()=>open(row.sessionId)),row?.sessionId&&!running&&button('原对话继续执行',()=>resume(row),busy),
            !lab.blocked&&lab.recheckId&&button('重新验收',recheck,busy)),
          h('nav',{className:'ar-switch','aria-label':'科研工作台'},[0,2,3,8,4,6,7,1,5].map(i=>
            h('button',{key:i,type:'button','aria-pressed':tab===tabs[i],onClick:()=>go(i)},tabs[i]))),
          libraryError&&tab!==tabs[5]&&hint(libraryError),view)),drawer&&detail());
    }


    function History({ entries, open }) {
      if (!entries.length) return h('div', { className: 'ar-empty' }, '暂无执行记录');
      const format = date => new Date(date).toLocaleString('zh-CN', { hour12: false });
      return h('div', { 'aria-label': '执行历史' }, entries.map(entry => {
        const label = entry.resolvedBy ? '已由原对话补验' : entry.status === 'sending' ? '待确认' : statusMeta(entry).label;
        const times = [entry.startedAt && '开始 ' + format(entry.startedAt),
          entry.deliveredAt && '已保存 ' + format(entry.deliveredAt),
          entry.endedAt && '结束 ' + format(entry.endedAt)].filter(Boolean);
        return h('article', { className: 'ar-log', key: entry.messageId || entry.sessionId + entry.index },
          h('div', { className: 'ar-logTitle' },
            h('strong', null, (entry.index + 1) + '. ' + (entry.title || entry.prompt?.split('\n')[0] || '子任务')),
            h('span', { className: 'ar-meta' }, (entry.continued ? '续跑 · ' : '') + label),
            h('button', { className: 'ar-btn ar-btnOutline', type: 'button', onClick: () => open(entry.sessionId) }, '打开关联对话')),
          h('div', { className: 'ar-summary' }, times.length ? times.join(' · ') : '旧版记录 · 未记录时间'),
          entry.recovery && h('p',{className:'ar-summary'},'异常恢复 #'+entry.recovery.attempt+' · '+
            entry.recovery.cause+' · '+({hold:'暂停',restart:'重启未完成作业',finalize:'仅验收'}[entry.recovery.decision] || '诊断')+
            (entry.recovery.reason?' · '+entry.recovery.reason:'')),
          entry.acceptanceFailures?.map((item,i)=>h('p',{className:'ar-summary',key:'check-'+i},
            format(item.at)+' · 验收未通过 · '+item.reason)),
          entry.continuations?.length > 0 && h('p', { className:'ar-summary' },
            '原对话续写 · ' + entry.continuations.map(item => (item.manual ? '手动 ' : item.cause === 'stall' ? '响应超时 ' : item.cause === 'context' ? '压缩上下文后 ' : '自动 ') + format(item.sentAt)).join(' · ')),
          entry.reason && entry.reason !== 'completed' && h('p', { className: 'ar-summary' },
            entry.resolvedBy ? '重试提交了总结，已复验并采纳原对话的实验结果。' : entry.reason),
          entry.correction?.prompt && h('details',null,h('summary',null,'查看当次补正提示词'),h('pre',null,entry.correction.prompt)),
          entry.continuations?.map((item,i)=>item.prompt&&h('details',{key:item.id},h('summary',null,'查看第 '+(i+1)+' 次续写提示词'),h('pre',null,item.prompt))),
          entry.prompt && h('details', null, h('summary', null, entry.legacy ? '查看原任务' : '查看当次提示词'),
            h('pre', null, entry.prompt)));
      }));
    }

    function Detail({ onOpenSession, project, onBack }) {
      const endpoint = path => path + '?project=' + encodeURIComponent(project.id);
      const [state, setState] = React.useState(null);
      const [error, setError] = React.useState(null);
      const [search, setSearch] = React.useState('');
      const [showHistory, setShowHistory] = React.useState(false);
      const [statusFilter, setStatusFilter] = React.useState('all');
      const [selected, setSelected] = React.useState(null);
      const [draft, setDraft] = React.useState('');
      const [configuring, setConfiguring] = React.useState(false);
      const research = state?.research;
      const ideas = research?.pending ?? [];
      const [submitting, setSubmitting] = React.useState(false);
      const [submitError, setSubmitError] = React.useState(null);
      const [actionError, setActionError] = React.useState(null);

      const refresh = React.useCallback(async () => {
        try {
          const response = await fetch(endpoint(API_STATE), { cache: 'no-store' });
          if (!response.ok) {
            const body = await response.json().catch(() => null);
            throw new Error(body?.error || 'HTTP ' + response.status);
          }
          const value = await response.json();
          setState(value);
          setError(null);
        } catch (err) {
          setError(String(err && err.message ? err.message : err));
        }
      }, []);

      React.useEffect(() => {
        void refresh();
        const timer = setInterval(() => { void refresh(); }, 5000);
        return () => clearInterval(timer);
      }, [refresh]);

      const submit = async () => {
        const text = draft.trim();
        if (!state || text.length === 0 || submitting) return;
        setSubmitting(true);
        setSubmitError(null);
        try {
          const response = await fetch(endpoint(API_TASKS), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ prompt: text }),
          });
          const value = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
          setDraft('');
          setSearch('');
          setStatusFilter('all');
          await refresh();
        } catch (err) {
          setSubmitError(String(err && err.message ? err.message : err));
        } finally {
          setSubmitting(false);
        }
      };

      const removeTask = async (index) => {
        setActionError(null);
        try {
          const response = await fetch(endpoint(API_DELETE), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ index }),
          });
          const value = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
          if (selected === index) setSelected(null);
          await refresh();
        } catch (err) {
          setActionError(String(err && err.message ? err.message : err));
        }
      };

      const openSession = async id => {
        try {
          setActionError(null);
          await onOpenSession(id);
        } catch (err) {
          setActionError('无法打开关联对话：' + (err.message || String(err)));
        }
      };

      const continueTask = async task => {
        if (submitting || state?.chainActive) return;
        setSubmitting(true);
        setActionError(null);
        try {
          const response = await fetch(endpoint(API_CONTROL), {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'continue', index: task.index, sessionId: task.sessionId }),
          });
          if (!response.ok) throw new Error((await response.json()).error || '无法继续任务');
          setStatusFilter('all');
          await refresh();
        } catch (err) {
          setActionError(err.message || String(err));
        } finally {
          setSubmitting(false);
        }
      };

      const controlProject = async action => {
        if (!state || submitting) return;
        setSubmitting(true);
        setActionError(null);
        try {
          const response = await fetch(endpoint(API_CONTROL), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action, messageId: action === 'recheck' ? state.lab.recheckId : undefined }),
          });
          const value = await response.json().catch(() => ({}));
          await refresh();
          if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
        } catch (err) {
          setActionError(String(err && err.message ? err.message : err));
        } finally { setSubmitting(false); }
      };

      const togglePause = () => controlProject(state.paused ? 'resume' : 'pause');
      if (configuring) return h('div', { className:'ar-page' }, h('style', null, css),
        h('div', { className:'ar-labEditor' }, h(LabForm, { project, state,
          onClose: () => setConfiguring(false), onSaved: async () => { await refresh(); setConfiguring(false); } })));
      if (state?.lab) return h(LabDetail, { state, project, onBack, onEdit: () => setConfiguring(true),
        toggle: togglePause, recheck: () => controlProject('recheck'), open: openSession, resume: continueTask, busy: submitting, error: actionError || error, reload: refresh });
      const tasks = state?.tasks ?? [];
      const counts = state?.counts ?? { total: tasks.length, stopped: 0, sent: 0, done: 0, running: 0, pending: 0 };
      const query = search.trim().toLowerCase();
      const rows = tasks.filter(task => {
        if (statusFilter !== 'all' && task.status !== statusFilter) return false;
        if (query === '') return true;
        return (task.title || '').toLowerCase().includes(query)
          || (task.prompt || '').toLowerCase().includes(query);
      });
      const selectedTask = selected !== null ? tasks.find(t => t.index === selected) ?? null : null;
      const progressPct = counts.total > 0 ? Math.round((counts.done / counts.total) * 100) : 0;
      const modeLabel = state?.sessionMode === 'new' ? '新会话模式' : '同会话模式';

      return h('div', { className: 'ar-page' },
        h('style', null, css),
        h('div', { className: 'ar-scroll' },
          h('div', { className: 'ar-content' },
            h('button', { className: 'ar-pill ar-back', type: 'button', onClick: onBack }, '‹ 返回大任务列表'),
            h('div', { className: 'ar-heading' },
              h('h1', null, project.name),
              h('div', { className: 'ar-headingActions' },
                state
                  ? h('button', {
                      type: 'button',
                      className: `ar-pill${state.paused ? '' : ' ar-pillDanger'}`,
                      disabled: submitting || state.continuingHistory || state.sessionMode === "new" && !state.chainActive && !counts.pending && !(research?.template && ideas.length),
                      title: state.paused
                        ? '按队列顺序执行，每个任务使用独立对话'
                        : '暂停后,当前任务完成时不再投递下一个',
                      onClick: () => { void togglePause(); },
                    }, state.continuingHistory ? '原对话执行中' : !state.paused ? '⏸ 暂停投递' : state.chainActive ? '▶ 继续运行' : state.problem ? '▶ 重试当前任务' : '▶ 启动队列')
                  : null,
              ),
            ),
            state
              ? h('div', { className: 'ar-summary' },
                  `${modeLabel} · ${research ? '科研清单待办 ' + ideas.length + ' 项' : '最多 ' + state.maxRounds + ' 轮'} · 已完成 ${counts.done}/${counts.total}${state.chainActive ? ' · 链条运行中' : ''}${state.paused && !state.continuingHistory ? (state.chainActive ? ' · 完成后暂停' : (counts.pending || (research?.template && ideas.length)) ? ' · 等待启动' : ' · 无待执行任务') : ''}`)
              : null,
            state?.sessionMode === 'new' && h('div', { className:'ar-notice' },
              h('p', null, '自主科研 · 智能体自行选题、训练和验收，灵感耗尽后自动总结并寻找新方向。'),
              h('button', { className:'ar-btn ar-btnPrimary', type:'button', disabled: state.chainActive || !state.paused,
                onClick: () => setConfiguring(true) }, '切换到自主科研')),
            state?.workspace && h('div', { className: 'ar-summary' }, '工作区 · ' + state.workspace),
            state?.instructions && h('details', { className: 'ar-disclosure' },
              h('summary', null, '大任务内容'),
              h('div', null, state.instructions)),
            state?.problem ? h('p', { role: 'alert' }, state.problem) : null,
            // Progress bar for the whole queue.
            state && counts.total > 0
              ? h('div', { className: 'ar-progress' },
                  h('div', { className: 'ar-progressTrack' },
                    h('div', { className: 'ar-progressFill', style: { width: `${progressPct}%` } }),
                  ),
                  h('span', { className: 'ar-progressText' }, `${progressPct}%`),
                )
              : null,
            error
              ? h('div', { className: 'ar-notice' }, h('p', null, `读取任务失败：${error}`))
              : null,
            actionError
              ? h('div', { className: 'ar-notice' },
                  h('p', null, actionError),
                  h('button', {
                    type: 'button', className: 'ar-iconBtn', 'aria-label': '关闭提示',
                    onClick: () => setActionError(null),
                  }, '✕'),
                )
              : null,
            h('div', { className: 'ar-switch' },
              h('button', { type: 'button', 'aria-pressed': !showHistory, onClick: () => setShowHistory(false) }, '子任务'),
              h('button', { type: 'button', 'aria-pressed': showHistory, onClick: () => setShowHistory(true) }, '执行历史')),
            showHistory ? h(History, { entries: state?.history ?? [], open: openSession }) : h('div', null,
            h('div', { className: 'ar-filters', role: 'group', 'aria-label': '按状态筛选' },
              STATUS_TABS.map(tab => {
                if (['sent', 'stopped'].includes(tab.id) && !counts[tab.id] && statusFilter !== tab.id) return null;
                const count = tab.id === 'all' ? counts.total : (counts[tab.id] ?? 0);
                return h('button', {
                  key: tab.id, type: 'button',
                  className: `ar-tab${statusFilter === tab.id ? ' ar-tabActive' : ''}`,
                  'aria-pressed': statusFilter === tab.id,
                  onClick: () => setStatusFilter(tab.id),
                },
                  tab.label,
                  h('span', { className: 'ar-tabCount' }, String(count)),
                );
              }),
            ),
            // Search field.
            h('div', { className: 'ar-searchRow' },
              h('div', { className: 'ar-searchField' },
                h('input', {
                  type: 'search', 'aria-label': '搜索任务',
                  placeholder: '搜索任务标题或内容…',
                  value: search,
                  onChange: (e) => setSearch(e.target.value),
                }),
                search !== ''
                  ? h('button', {
                      type: 'button', className: 'ar-searchClear', 'aria-label': '清除搜索',
                      onClick: () => setSearch(''),
                    }, '✕')
                  : null,
              ),
            ),
            // Task rows, or the centered empty state.
            !error && rows.length === 0
              ? h('div', { className: 'ar-empty', role: 'status' },
                  h('h2', null,
                    query !== '' ? '没有匹配的任务'
                      : statusFilter !== 'all' ? `没有${STATUS_TABS.find(t => t.id === statusFilter)?.label ?? ''}的任务`
                      : '队列为空 — 在下方输入框添加任务提示词'),
                )
              : h('ul', { className: 'ar-list', 'aria-label': '任务队列', 'aria-busy': !state && !error },
                  rows.map(task => h(TaskRow, {
                    key: task.index, task,
                    selected: selected === task.index,
                    onSelect: (index) => setSelected(prev => prev === index ? null : index),
                    onDelete: (index) => { void removeTask(index); },
                    onOpen: openSession, onContinue: continueTask,
                    locked: state.chainActive || !state.paused, busy: submitting,
                  })),
                ),
            // Selected-task detail strip, echoing the Schedule detail's quiet metadata.
            selectedTask
              ? h('div', { className: 'ar-notice ar-noticeInline' },
                  h('p', null,
                    h('strong', null, `任务 ${selectedTask.index + 1}：`),
                    selectedTask.prompt,
                  ),
                  h('button', {
                    type: 'button', className: 'ar-iconBtn', 'aria-label': '收起详情',
                    onClick: () => setSelected(null),
                  }, '✕'),
                )
              : null,
            // Composer, styled like the Schedule detail's instruction box.
            h('div', { className: 'ar-composer' },
              h('div', { className: 'ar-composerLabel' },
                research ? '科研通用提示词 ' : '添加子任务 ',
                (tasks.length > 0 || research?.template) && !draft && h('button', {
                  type: 'button', className: 'ar-pill', disabled: submitting,
                  onClick: () => setDraft(selectedTask?.prompt ?? (research?.template || tasks[tasks.length - 1].prompt)),
                }, selectedTask ? '复用选中提示词' : research?.template ? '编辑已保存提示词' : '复用上次提示词'),
              ),
              h('textarea', {
                className: 'ar-instruction',
                placeholder: research ? (research.template ? '已保存通用提示词，可直接启动队列。' : '输入一次通用提示词，保存后点击「启动队列」…') : '输入任务提示词，添加后点击「启动队列」…',
                value: draft,
                disabled: submitting,
                'aria-label': '任务提示词',
                onChange: (e) => setDraft(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); }
                },
              }),
              h('div', { className: 'ar-composerFooter' },
                h('span', { className: 'ar-composerHint' },
                  research ? 'BACKLOG.md · ' + (ideas.length ? ideas.map(i => '#' + i.id).join('、') : '暂无待办')
                    + '。启动时每项分配一个新对话，新增灵感留到下一批。' : 'Ctrl+Enter 快速添加'),
                submitError ? h('span', { className: 'ar-error' }, submitError) : null,
                h('button', {
                  type: 'button', className: 'ar-btn ar-btnPrimary',
                  disabled: !state || (research && state.chainActive) || draft.trim().length === 0 || submitting,
                  onClick: () => { void submit(); },
                }, submitting ? '添加中…' : research ? '保存并同步清单' : '加入队列'),
              ),
            ),
            ),
          ),
        ),
      );
    }

    function PanelIcon({ size }) {
      // A simple "loop with play" glyph drawn as paths, matching the host icon
      // weight; no external icon package dependency.
      return h('svg', {
        width: size, height: size, viewBox: '0 0 36 36', fill: 'none',
        'aria-hidden': true,
        style: { display: 'block' },
      },
        h('path', {
          d: 'M18 6a12 12 0 1 1-11.3 8',
          stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round',
        }),
        h('path', { d: 'M6.2 8.6l.9 5.6 5.6-.9', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', { d: 'M15.5 13.5l7 4.5-7 4.5z', fill: 'currentColor' }),
      );
    }

    return {
      inject: ['slots', 'uiWorkspace', 'sessions', 'workspaces', 'locale', 'remote', 'remote.session'],
      apply(ctx) {
        // Cordis checks nested services separately. Never probe remote.models
        // on the parent context, even with optional chaining. Older DSH
        // installations expose the catalog under remote.session instead.
        let loadModels;
        ctx.inject?.(['remote', 'remote.models'], scope => {
          const load = () => scope.remote.models.catalog();
          loadModels = load;
          scope.effect(() => () => { if (loadModels === load) loadModels = undefined; });
        });
        const modelHost = {
          slots:ctx.slots, locale:ctx.locale,
          loadCatalog:() => {
            if (loadModels) return loadModels();
            if (typeof ctx.remote?.session?.modelCatalog === 'function') return ctx.remote.session.modelCatalog();
            throw new Error('DSH 模型目录服务尚未就绪，请稍后重试。');
          }
        };
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'auto-round',
          order: 12,
          label: '自动轮次',
        }, PanelIcon));
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'auto-round',
          inject: () => ({
            modelHost: ctx.remote ? modelHost : undefined,
            onOpenSession: sessionId => {
              const workspaces = ctx.workspaces.list.getSnapshot();
              const sessions = ctx.sessions.list.getSnapshot();
              if (workspaces.state === 'error') throw new Error('工作区加载失败，请稍后重试。');
              if (sessions.phase === 'pending' || workspaces.phase === 'pending') {
                throw new Error('正在同步对话列表，请稍后重试。');
              }
              if (workspaces.archivedSessionIds.includes(sessionId)) throw new Error('对话已归档，请先恢复。');
              if (!sessions.ids.includes(sessionId)) throw new Error('找不到关联对话，请检查是否已删除。');
              return ctx.uiWorkspace.openSession(sessionId);
            },
          }),
        }, Panel));
      },
    };
  },
});
