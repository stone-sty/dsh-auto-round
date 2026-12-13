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
      .ar-heading {
        display: flex; flex-wrap: wrap; align-items: center;
        justify-content: space-between; gap: 16px;
        padding-top: 28px; margin-bottom: 8px;
      }
      .ar-heading h1 {
        margin: 0; font-size: 20px; line-height: 28px; font-weight: 500;
      }
      .ar-projectRow {
        position: relative;
        width: 100%; display: flex; align-items: center; gap: 18px;
        margin: 12px 0; padding: 18px 20px; box-sizing: border-box;
        border: 1px solid var(--dsw-alias-border-l3); border-radius: 14px;
        color: inherit; text-align: left; background: transparent; font: inherit; cursor: pointer;
      }
      .ar-projectRow:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .ar-project { flex: 1; min-width: 0; text-align: left; background: transparent; border: 0; padding: 0; font: inherit; color: inherit; cursor: pointer; }
      .ar-project::after { content: ""; position: absolute; inset: 0; border-radius: 14px; }
      .ar-projectToggle {
        position: relative; flex: none; display: inline-flex; align-items: center; gap: 7px;
        border: 0; border-radius: 10px; padding: 8px 17px; font: inherit; font-weight: 500;
        color: white; cursor: pointer; line-height: 20px;
      }
      .ar-projectToggle.start { background: #d43737; }
      .ar-projectToggle.pause { background: #2463df; }
      .ar-projectToggle:hover:not(:disabled) { filter: brightness(.92); }
      .ar-projectToggle:disabled { opacity: .55; cursor: wait; }
      @container (max-width: 520px) {
        .ar-projectRow { flex-wrap: wrap; gap: 12px; }
        .ar-projectRow .ar-project { flex-basis: 100%; }
        .ar-projectLink { margin-left: auto; }
      }
      .ar-projectInfo { flex: 1; min-width: 0; display: grid; gap: 7px; }
      .ar-log { padding: 15px 0; border-bottom: 1px solid var(--dsw-alias-border-l3); }
      .ar-logTitle { display: flex; align-items: center; gap: 12px; justify-content: space-between; flex-wrap: wrap; }
      .ar-logTitle strong { flex: 1; min-width: 150px; font-weight: 500; overflow-wrap: anywhere; }
      .ar-log .ar-summary { margin: 5px 0; }
      .ar-log summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 13px; }
      .ar-log pre { font: inherit; font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
      .ar-switch { display: flex; gap: 20px; margin: 16px 0; border-bottom: 1px solid var(--dsw-alias-border-l3); }
      .ar-switch button { padding: 8px 0; border: 0; border-bottom: 2px solid transparent; color: var(--dsw-alias-label-tertiary); background: transparent; font: inherit; cursor: pointer; }
      .ar-switch button[aria-pressed=true] { border-color: currentColor; color: var(--dsw-alias-label-primary); font-weight: 500; }
      .ar-labStats { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 12px; margin: 20px 0; }
      .ar-labStats > div { display: grid; padding: 14px 16px; gap: 6px; background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-interactive-bg-hover, #f7f8fa)); border-radius: 14px; }
      .ar-labStats span { color: var(--dsw-alias-label-secondary); font-size: 13px; }
      .ar-labStats strong { font-size: 24px; font-weight: 500; font-variant-numeric: tabular-nums; }
      .ar-labNote { margin: 22px 0; }
      .ar-labNote h3 { margin: 0 0 6px; font-size: 15px; font-weight: 550; }
      .ar-labText { white-space: pre-wrap; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; line-height: 1.8; }
      .ar-labNumbers { display: flex; gap: 12px; font-variant-numeric: tabular-nums; flex-wrap: wrap; margin: 10px 0; }
      .ar-labNumbers span { background: var(--dsw-alias-interactive-bg-hover); padding: 4px 10px; border-radius: 8px; }
      .ar-labEditor { display: flex; justify-content: flex-end; flex: 1; min-height: 0; }
      .ar-labEditor .ar-create { max-width: 100%; flex-basis: 660px; margin: 0 auto; border-right: 1px solid var(--line); }
      .ar-page .ar-scroll .ar-content > button:first-child { margin-top: 20px; }
      .ar-projectName { font-size: 16px; font-weight: 500; overflow-wrap: anywhere; }
      .ar-project .ar-summary { margin: 0; }
      .ar-project .ar-progressTrack { width: 100%; display: block; }
      .ar-project .ar-progressFill { height: 100%; display: block; }
      .ar-projectLink { color: var(--dsw-alias-state-business-primary); font-size: 13px; }
      .ar-back { margin-top: 22px; }
      .ar-back + .ar-heading { padding-top: 14px; }
      .ar-split { display: flex; min-height: 0; flex: 1; position: relative; container-type: inline-size; }
      .ar-split > .ar-scroll { min-width: 0; }
      .ar-create, .ar-create * { box-sizing: border-box; }
      .ar-create {
        --line: var(--dsw-alias-border-l3, #dedede);
        display: flex; flex-direction: column; flex: 0 0 clamp(390px, 47%, 500px);
        min-width: 0; border-left: 1px solid var(--line); background: var(--dsw-alias-bg-base, white);
      }
      .ar-createHead, .ar-createFoot {
        display: flex; align-items: center; flex: none; gap: 12px; padding: 14px 24px;
      }
      .ar-createHead { border-bottom: 1px solid var(--line); justify-content: space-between; }
      .ar-createHead h2 { font-size: 15px; font-weight: 500; margin: 0; }
      .ar-createHead .ar-iconBtn { font-size: 22px; }
      .ar-createFoot { border-top: 1px solid var(--line); justify-content: flex-end; padding-block: 18px; }
      .ar-createBody { flex: 1; min-height: 0; overflow-y: auto; padding: 24px; }
      .ar-field { display: grid; gap: 9px; margin-bottom: 22px; font-size: 15px; }
      .ar-create input, .ar-create textarea, .ar-create select {
        background: transparent; color: inherit; font: inherit; min-width: 0;
        border: 1px solid var(--line); border-radius: 11px; width: 100%; padding: 8px 12px;
      }
      .ar-create textarea { min-height: 82px; resize: vertical; padding: 13px; line-height: 1.65; }
      .ar-create input:focus, .ar-create textarea:focus, .ar-create select:focus-visible {
        outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px;
      }
      .ar-settings { border: 1px solid var(--line); border-radius: 14px; padding: 0 14px; margin-bottom: 20px; }
      .ar-setting { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 50px; }
      .ar-setting + .ar-setting { border-top: 1px solid var(--line); }
      .ar-setting select { width: auto; max-width: 65%; text-align: right; padding: 6px 3px; border: none; }
      .ar-setting option { background: var(--dsw-alias-bg-base, white); color: var(--dsw-alias-label-primary); }
      .ar-create .ar-btn, .ar-projectNew { height: 34px; border-radius: 10px; padding-inline: 15px; }
      .ar-create .ar-btnPrimary, .ar-btn.ar-projectNew {
        background: var(--dsw-alias-label-primary, #151619); color: var(--dsw-alias-bg-base, white);
      }
      .ar-createFoot .ar-error { flex: 1; overflow-wrap: anywhere; }
      .ar-create .ar-cancel { background: transparent; color: inherit; }
      @container (max-width: 760px) {
        .ar-create { position: absolute; inset: 0; z-index: 2; border-left: 0; }
      }
      .ar-headingActions { display: flex; flex: none; align-items: center; gap: 16px; white-space: nowrap; }
      .ar-pill {
        display: inline-flex; align-items: center; gap: 6px; height: 28px;
        padding: 0 12px; border-radius: 14px; border: 0.5px solid var(--dsw-alias-border-l3);
        background: transparent; color: var(--dsw-alias-label-secondary);
        font-size: 12px; line-height: 20px; cursor: pointer; transition: background 0.15s;
      }
      @media (hover: hover) { .ar-pill:hover { background: var(--dsw-alias-interactive-bg-hover); } }
      .ar-pillDanger { color: var(--dsw-alias-state-error-primary); --dsh-button-outline-color: var(--dsw-alias-state-error-primary); }
      .ar-pill:disabled { opacity: 0.5; cursor: default; }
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
      .ar-tabCount { margin-left: 4px; font-size: 12px; color: var(--dsw-alias-label-caption); }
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
      .ar-rowActions .ar-btn { white-space: nowrap; }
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
      @media (hover: hover) { .ar-iconBtn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); } }
      .ar-iconBtnDanger:hover { color: var(--dsw-alias-state-error-primary); }
      .ar-empty {
        display: flex; align-items: center; flex-direction: column;
        padding: 48px 20px; text-align: center;
        color: var(--dsw-alias-label-tertiary); font-size: 14px;
      }
      .ar-empty h2 { margin: 0 0 8px; font-size: 14px; line-height: 1.6; font-weight: 400; }
      .ar-composer { margin-top: 20px; }
      .ar-composerLabel { margin: 0 0 8px; font-size: 13px; color: var(--dsw-alias-label-secondary); }
      .ar-instruction {
        box-sizing: border-box; display: block; width: 100%; max-width: 100%;
        min-height: 112px; max-height: 220px; field-sizing: content;
        margin: 0; padding: 12px; border: 0.5px solid var(--dsw-alias-border-l3);
        border-radius: 16px; outline: 0; background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px;
        line-height: 24px; resize: none; transition: border-color 0.15s;
      }
      @media (hover: hover) { .ar-instruction:hover { border-color: var(--dsw-alias-border-l2); } }
      .ar-instruction:focus { border-color: var(--dsw-alias-state-business-primary); }
      .ar-composerFooter {
        display: flex; flex-wrap: wrap; align-items: center;
        justify-content: flex-end; gap: 8px; margin-top: 12px;
      }
      .ar-composerHint { flex: 1; min-width: 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; }
      .ar-btn {
        display: inline-flex; align-items: center; justify-content: center; gap: 6px;
        height: 32px; padding: 0 12px; border-radius: 16px; border: none;
        font-size: 13px; line-height: 20px; font-weight: 500; cursor: pointer;
        transition: opacity 0.15s, background 0.15s;
      }
      .ar-btnPrimary { background: var(--dsw-alias-state-business-primary); color: #fff; }
      @media (hover: hover) { .ar-btnPrimary:hover { opacity: 0.9; } }
      .ar-btnOutline {
        background: transparent; color: var(--dsw-alias-label-primary);
        border: 0.5px solid var(--dsw-alias-border-l2);
      }
      @media (hover: hover) { .ar-btnOutline:hover { background: var(--dsw-alias-interactive-bg-hover); } }
      .ar-btn:disabled { opacity: 0.5; cursor: default; }
      .ar-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 20px; }
      .ar-notice {
        display: flex; align-items: flex-start; flex-wrap: wrap; gap: 9px;
        margin: 0 0 20px; padding: 12px 14px; border-radius: 10px;
        background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-interactive-bg-hover));
        overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px;
      }
      .ar-notice p { flex: 1; margin: 0; }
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
            h('button', { className: 'ar-btn ar-btnPrimary ar-projectNew', type: 'button', disabled: editing,
              onClick: () => setEditing(true) }, '＋ 新建科研任务'),
          ),
          h('div', { className: 'ar-filters', style: { marginTop: 20 }, role: 'group', 'aria-label': '大任务状态' },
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
      const select = (key, value, set, options) => h('label', { className: 'ar-setting' }, key,
        h('select', { value, disabled: saving, onChange: e => set(e.target.value) },
          options.map(([id, text]) => h('option', { key: id, value: id }, text))));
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
            project ? fixed('关联工作区', state.workspace) : select('关联工作区', workspace, id => {
              setWorkspace(id); setMemory('isolated');
            }, choices.map(w => [w.id, w.name])),
            lab ? fixed('科研记忆', memory === '.' ? '工作区根目录' : memory === 'satrans' ? 'satrans/' : '独立目录') :
              select('科研记忆', memory, setMemory, [['isolated', '新建独立目录'], ['.', '工作区根目录'],
                ['satrans', choices.find(w => w.id === workspace)?.memory === 'satrans' ? 'satrans/（已有清单）' : 'satrans/']]),
            fixed('执行位置', '每轮独立新对话')),
          h('div', { className: 'ar-field', style: { marginBottom: 10 } }, '持续科研规则'),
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
            h('span', { className:'ar-meta' }, i.pending ? '待验证' : i.done ? '已验证' : i.status))));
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
          h('div', { className:'ar-switch', style: { flexWrap:'wrap' } }, tabs.map(label =>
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
            state?.instructions && h('details', { className: 'ar-summary' },
              h('summary', { style: { cursor: 'pointer' } }, '大任务内容'),
              h('div', { style: { whiteSpace: 'pre-wrap' } }, state.instructions)),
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
              ? h('div', { className: 'ar-notice', style: { marginTop: '12px', marginBottom: 0 } },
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
