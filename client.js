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
      .ar-labNote { margin: 22px 0; }
      .ar-labNote h3 { margin: 0 0 6px; font-size: 14px; line-height: 22px; font-weight: 500; }
      .ar-labText { white-space: pre-wrap; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; line-height: 22px; }
      .ar-labNumbers { display: flex; gap: 8px; font-variant-numeric: tabular-nums; flex-wrap: wrap; margin: 10px 0; }
      .ar-labNumbers span {
        padding: 2px 8px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: 8px;
        background: var(--dsw-alias-bg-layer-1); font-size: 13px; line-height: 20px;
      }
      .ar-labEditor { display: flex; flex: 1; min-height: 0; justify-content: center; overflow: auto; }
      .ar-labEditor .ar-create { flex: 0 0 min(660px, 100%); border-left: 0; }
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
      .ar-createFoot { border-top: 0.5px solid var(--line); justify-content: flex-end; padding: 16px var(--gutter); }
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

    function Panel({ onOpenSession }) {
      const [project, setProject] = React.useState(null);
      return project
        ? h(Detail, { key: project.id, project, onOpenSession, onBack: () => setProject(null) })
        : h(ProjectList, { onEnter: setProject });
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
            if (!disposed) { setProjects(data); setError(''); }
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
        h('div', { className: 'ar-scroll', inert: editing ? '' : undefined }, h('div', { className: 'ar-content' },
          h('div', { className: 'ar-heading' },
            h('h1', null, '自主科研'),
            h('button', { className: 'ar-btn ar-btnPrimary', type: 'button', disabled: editing,
              onClick: () => setEditing(true) }, '＋ 新建科研任务'),
          ),
          h('div', { className: 'ar-filters', role: 'group', 'aria-label': '大任务状态' },
            ['全部', '执行中', '待启动', '已暂停', '需处理', '已完成'].map(label =>
              h('button', { key: label, type: 'button', 'aria-pressed': label === filter,
                className: 'ar-tab' + (label === filter ? ' ar-tabActive' : ''),
                onClick: () => setFilter(label) }, label))),
          h('div', { className: 'ar-searchField' },
            h('input', { type: 'search', placeholder: '搜索大任务或工作区', 'aria-label': '搜索大任务或工作区',
              value: query, onChange: e => setQuery(e.target.value) })),
          projects && !visible.length && h('div', { className: 'ar-empty' }, '没有匹配的大任务'),
          error && h('p', { role: 'alert', className: 'ar-error' }, error),
          !projects && !error && h('p', null, '正在读取大任务…'),
          visible.map(p => {
            const c = p.counts;
            const pct = c?.total ? Math.round(c.done * 100 / c.total) : 0;
            const stats = p.lab ? '已完成 ' + p.lab.total + ' 个阶段 · 待验证 ' + p.ideas + ' 项' : c ? [`已完成 ${c.done}/${c.total}`, c.running && '执行中 ' + c.running,
              c.stopped && '已中止 ' + c.stopped, c.sent && '待核实 ' + c.sent,
              p.ideas != null ? '科研清单待办 ' + p.ideas : '待执行 ' + c.pending].filter(Boolean).join(' · ') : '';
            const action = p.paused ? '启动' : '暂停';
            const hint = p.paused ? (p.chainActive ? '恢复自动接续' : c?.stopped ? '新对话重试当前阶段' : '启动科研') : '本轮结束后暂停，不中断当前训练';
            const message = controlError?.id === p.id ? controlError.message : p.problem;
            return h('div', { key:p.id, className:'ar-projectRow' },
              h('button', { type: 'button', className: 'ar-project', 'aria-label': p.name + (p.lab ? ' · 科研概览' : ' · 查看子任务'), onClick: () => onEnter(p) },
              h('span', { className: 'ar-projectInfo' },
                h('span', { className: 'ar-projectName' }, p.name),
                h('span', { className: 'ar-summary' }, [projectStatus(p), p.workspace, stats].filter(Boolean).join(' · ')),
                p.lab && h('span', { className:'ar-summary' }, p.lab.latest ? '最近完成 · ' + p.lab.latest : p.lab.goal),
                p.lab && p.chainActive && p.paused && h('span', { className:'ar-summary' }, '本轮结束后暂停'),
                message && h('span', { className: 'ar-error', role:'alert' }, message),
                !p.lab && c?.total > 0 && h('span', { className: 'ar-progressTrack' },
                  h('span', { className: 'ar-progressFill', style: { width: pct + '%' } })),
              )),
              p.lab && h('button', {
                type:'button', className:'ar-projectToggle ' + (p.paused ? 'start' : 'pause'),
                title:hint, 'aria-label':action + ' · ' + p.name, disabled:Boolean(busyId),
                onClick: () => toggleProject(p),
              }, h('svg', { width:14, height:14, viewBox:'0 0 16 16', fill:'currentColor', 'aria-hidden':true },
                h('path', { d:p.paused ? 'M3 1.5v13L14 8z' : 'M3 2h4v12H3zM9 2h4v12H9z' })),
                busyId === p.id ? '处理中…' : action),
              h('span', { className: 'ar-projectLink' }, p.lab ? '科研概览 ›' : '查看子任务 ›'),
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
            h('path', { d: 'M4 6.5 8 10.5 12 6.5', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))),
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

    function LabForm({ project, state, onClose, onSaved }) {
      const lab = state?.lab;
      const [name, setName] = React.useState(project?.name ?? '');
      const [goal, setGoal] = React.useState(lab?.goal ?? (project?.name === '脑机接口科研'
        ? '提高运动想象脑电解码的泛化性能，验证有科研价值的模型改进，保证对照公平且结果可复现。' : ''));
      const [content, setContent] = React.useState(lab?.prompt ?? state?.defaultInstructions ?? basePrompt);
      const [workspace, setWorkspace] = React.useState('default');
      const [memory, setMemory] = React.useState(lab?.memory ?? state?.defaultMemory ?? 'isolated');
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
      const valid = Boolean((project || choices.length) && name.trim() && goal.trim() && content.trim());
      async function save(e) {
        e.preventDefault();
        if (!valid || saving) return;
        setSaving(true);
        setError('');
        try {
          const endpoint = project ? '/api/auto-round/research?project=' + encodeURIComponent(project.id) : path;
          const response = await fetch(endpoint, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ source: 'lab', name: name.trim(), goal: goal.trim(), content: content.trim(), workspace, memory }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || '保存失败');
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
          !project && h('label', { className: 'ar-field' }, '科研任务名称',
            h('input', { autoFocus: true, required: true, maxLength: 60, value: name, disabled: saving,
              placeholder: '例如：运动想象脑电解码研究', onChange: e => setName(e.target.value) })),
          h('label', { className: 'ar-field' }, '长期科研目标',
            h('textarea', { required: true, rows: 3, value: goal, disabled: saving, autoFocus: Boolean(project),
              placeholder: '说明数据集、优化方向和主要评价指标', onChange: e => setGoal(e.target.value) })),
          h('label', { className: 'ar-field' }, '通用科研提示词',
            h('textarea', { required: true, rows: 4, value: content, disabled: saving,
              placeholder: '每个独立对话都使用这一份指令', onChange: e => setContent(e.target.value) })),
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
            fixed('执行位置', '每轮独立新对话')),
          h('div', { className: 'ar-field' }, '持续科研规则'),
          h('div', { className: 'ar-settings' },
            fixed('任务选择', '智能体自主选题'), fixed('灵感不足', '提出可验证假设'),
            fixed('灵感耗尽', '先总结，再探索新方向'), fixed('下一轮', '验收通过后自动启动')),
          h('p', { className: 'ar-summary' }, '每轮自动附加同一份验收约定。保存后需手动启动，持续运行会消耗模型额度和训练资源。'),
          project && !lab && h('p', { className: 'ar-summary' }, '保留旧对话和已执行记录。尚未执行的灵感由智能体从清单自主选择。')),
        h('footer', { className: 'ar-createFoot' },
          error && h('span', { className: 'ar-error', role: 'alert' }, error),
          h('button', { className: 'ar-btn ar-cancel', type: 'button', disabled: saving, onClick: onClose }, '放弃'),
          h('button', { className: 'ar-btn ar-btnPrimary', type: 'submit', disabled: saving || !valid }, saving ? '保存中…' : project ? '保存设置' : '创建')));
    }

    function LabDetail({ state, project, onBack, onEdit, toggle, open, resume, busy, error }) {
      const [tab, setTab] = React.useState('科研概览');
      const lab = state.lab;
      const running = state.chainActive;
      const row = state.tasks[state.cursor];
      const pending = lab.ideas.filter(i => i.pending);
      const experiments = lab.results.filter(r => r.phase === 'experiment');
      const last = lab.results.at(-1);
      const button = (text, click, disabled, primary = false) => h('button', {
        type: 'button', disabled, className: 'ar-btn ' + (primary ? 'ar-btnPrimary' : 'ar-btnOutline'), onClick: click
      }, text);
      const note = (title, text) => h('section', { className: 'ar-labNote' },
        h('h3', null, title), h('div', { className: 'ar-labText' }, text || '暂无记录'));
      const outcome = r => h('article', { className: 'ar-log', key: r.runId },
        h('div', { className: 'ar-logTitle' }, h('strong', null, (r.ideaId ? '#' + r.ideaId + ' · ' : '') + r.title),
          button('打开关联对话', () => open(r.sessionId))),
        h('div', { className: 'ar-summary' }, [r.model, new Date(r.endedAt).toLocaleString('zh-CN')].filter(Boolean).join(' · ')),
        h('div', { className: 'ar-labText' }, r.summary),
        h('div', { className: 'ar-labNumbers' }, Object.entries(r.metrics).map(([k,v]) => h('span', { key:k }, k + ' ' + v))),
        h('div', { className: 'ar-summary' }, r.artifacts.join(' · ')));
      const tabs = ['科研概览', '执行历史', '灵感队列', '实验结果', '科研发现', '任务设置'];
      let view;
      if (tab === tabs[0]) view = h('div', null,
        h('div', { className: 'ar-labStats' }, [['累计阶段',lab.results.length],['完成实验',experiments.length],['待验证灵感',pending.length]].map(([label,n]) =>
          h('div', { key:label }, h('span', null, label), h('strong', null, n)))),
        note('长期科研目标', lab.goal),
        last && h('section', { className:'ar-labNote' }, h('h3', null, '最近完成'), outcome(last)),
        note('当前最佳模型', lab.best), note('阶段总结', lab.summary));
      if (tab === tabs[1]) view = h(History, { entries:state.history, open });
      if (tab === tabs[2]) view = h('div', null,
        h('p', { className:'ar-summary' }, '由智能体读取 BACKLOG.md 并自行选题。灵感不足时补充，耗尽后总结探索。'),
        !lab.ideas.length && note('灵感队列', lab.ready ? '待总结并探索新方向' : '启动后由智能体初始化'),
        [...lab.ideas].sort((a,b) => Number(b.pending)-Number(a.pending)).map(i =>
          h('div', { className:'ar-log ar-logTitle', key:i.id }, h('strong', null, '#' + i.id + ' · ' + i.title),
            h('span', { className:'ar-meta', title: i.status }, ideaStatus(i)))));
      if (tab === tabs[3]) view = h('div', null, [...experiments].reverse().map(outcome), note('实验日志 · 最近记录', lab.log));
      if (tab === tabs[4]) view = h('div', null, note('科研发现', lab.findings), note('阶段总结', lab.summary));
      if (tab === tabs[5]) view = h('div', null,
        note('科研记忆目录', lab.memory === '.' ? '工作区根目录' : lab.memory + '/'),
        note('通用科研提示词', lab.prompt),
        note('验收规则', 'DSH 回合正常结束，训练进程已退出，完成标记与本轮一致，检查产物及科研记录。'),
        button('编辑科研设置', onEdit, running || !state.paused || Boolean(row)),
        h('details', { className:'ar-labNote' }, h('summary', null, '查看每轮实际发送的完整提示词'), h('div', { className:'ar-labText' }, lab.effectivePrompt)));
      return h('div', { className:'ar-page' }, h('style', null, css),
        h('div', { className:'ar-scroll' }, h('div', { className:'ar-content' },
          button('‹ 返回大任务列表', onBack),
          h('div', { className:'ar-heading' }, h('h1', null, project.name),
            button(!state.paused ? '本轮后暂停' : running ? '恢复自动接续' : row ? '新对话重试' : '启动科研', toggle, busy, true)),
          h('div', { className:'ar-summary' }, [state.workspace, '自主科研', running ? (state.paused ? '本轮结束后暂停' : '执行中') : state.problem ? '需处理' : lab.results.length ? '已暂停' : '待启动',
            running ? '第 ' + (lab.results.length + 1) + ' 轮' : row ? '本轮待验收' : '下一阶段 · ' + lab.stage].join(' · ')),
          lab.live && h('div', { className: 'ar-notice' }, [lab.live.title || '训练中', lab.live.pids.length && '已登记 PID ' + lab.live.pids.join('、')].filter(Boolean).join(' · ')),
          (error || state.problem) && h('p', { className: 'ar-notice', role:'alert' }, error || state.problem),
          row?.sessionId && h('div', { className:'ar-logTitle' },
            button('打开关联对话', () => open(row.sessionId)), !running && button('原对话继续执行', () => resume(row), busy)),
          h('div', { className:'ar-switch' }, tabs.map(label =>
            h('button', { key:label, type:'button', 'aria-pressed': tab === label, onClick: () => setTab(label) }, label))),
          view)));
    }

    function History({ entries, open }) {
      if (!entries.length) return h('div', { className: 'ar-empty' }, '暂无执行记录');
      const format = date => new Date(date).toLocaleString('zh-CN', { hour12: false });
      return h('div', { 'aria-label': '执行历史' }, entries.map(entry => {
        const label = entry.status === 'sending' ? '待确认' : statusMeta(entry).label;
        const times = [entry.startedAt && '开始 ' + format(entry.startedAt),
          entry.deliveredAt && '已保存 ' + format(entry.deliveredAt),
          entry.endedAt && '结束 ' + format(entry.endedAt)].filter(Boolean);
        return h('article', { className: 'ar-log', key: entry.messageId || entry.sessionId + entry.index },
          h('div', { className: 'ar-logTitle' },
            h('strong', null, (entry.index + 1) + '. ' + (entry.title || entry.prompt?.split('\n')[0] || '子任务')),
            h('span', { className: 'ar-meta' }, (entry.continued ? '续跑 · ' : '') + label),
            h('button', { className: 'ar-btn ar-btnOutline', type: 'button', onClick: () => open(entry.sessionId) }, '打开关联对话')),
          h('div', { className: 'ar-summary' }, times.length ? times.join(' · ') : '旧版记录 · 未记录时间'),
          entry.reason && entry.reason !== 'completed' && h('p', { className: 'ar-summary' }, entry.reason),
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

      const togglePause = async () => {
        if (!state || submitting) return;
        setSubmitting(true);
        setActionError(null);
        try {
          const response = await fetch(endpoint(API_CONTROL), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: state.paused ? 'resume' : 'pause' }),
          });
          const value = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
          await refresh();
        } catch (err) {
          setActionError(String(err && err.message ? err.message : err));
        } finally { setSubmitting(false); }
      };

      if (configuring) return h('div', { className:'ar-page' }, h('style', null, css),
        h('div', { className:'ar-labEditor' }, h(LabForm, { project, state,
          onClose: () => setConfiguring(false), onSaved: async () => { await refresh(); setConfiguring(false); } })));
      if (state?.lab) return h(LabDetail, { state, project, onBack, onEdit: () => setConfiguring(true),
        toggle: togglePause, open: openSession, resume: continueTask, busy: submitting, error: actionError || error });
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
      inject: ['slots', 'uiWorkspace', 'sessions', 'workspaces'],
      apply(ctx) {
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
