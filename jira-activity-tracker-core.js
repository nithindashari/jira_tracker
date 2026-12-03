(function (window) {
  'use strict';

  function start(CONFIG) {

    if (!CONFIG) {
      console.error('[Jira Tracker] Configuration missing.');
      return;
    }
    const TRACKER_VERSION = '3.7.2';

    const {
      JIRA_CLOUD_ID,
      JIRA_API_BASE,
      JIRA_EMAIL,
      JIRA_API_TOKEN,
      ELIGIBLE_TICKET_PROJECTS,
      MIN_TIME_THRESHOLD_SECONDS,
      MAX_MANUAL_DAILY_SECONDS,
      JIRA_WORKLOG_COMMENT
    } = CONFIG;

      // Validate the settings required to initialize the tracker.
    // Email and API token can be checked when pushing a worklog.
    if (
      !JIRA_API_BASE ||
      !Array.isArray(ELIGIBLE_TICKET_PROJECTS) ||
      !ELIGIBLE_TICKET_PROJECTS.length
    ) {
      console.error(
        '[Jira Tracker] Invalid configuration. Check JIRA_API_BASE and ELIGIBLE_TICKET_PROJECTS.'
      );
      return;
    }

  const IDLE_MS = 5 * 60 * 1000;

  // Do not change this key: existing tracking data is preserved.
  const STORE = 'jiraActivityTracker_v1_' + location.hostname;

  // Push history is intentionally stored separately.
  const PUSH_STORE = STORE + '_jira_push_history_v1';
  const PUSH_LOCK_KEY = PUSH_STORE + '_lock';

  const WIDGET_ID = 'jira-activity-tracker-widget';
  const POPUP_ID = 'jira-activity-report-popup';
  const WIDGET_STATE_KEY = STORE + '_widget_minimized_v1';

  const TAB_ID = Math.random().toString(36).slice(2);
  const LEASE_KEY = STORE + '_active_tab';
  const LEASE_MS = 12000;

  
	 
  // Automatically matches tickets such as CDE-123, ABC-456, etc.

	const ELIGIBLE_TICKET_REGEX = new RegExp(
	  `^(?:${ELIGIBLE_TICKET_PROJECTS.join('|')})-\\d+$`,
	  'i'
	);

  function looksLikeJira() {
    return /atlassian\.net$/i.test(location.hostname) ||
      /jira/i.test(document.title) ||
      /\/browse\/[A-Z][A-Z0-9_]+-\d+/i.test(location.pathname) ||
      /selectedIssue=[A-Z][A-Z0-9_]+-\d+/i.test(location.href);
  }

  if (!looksLikeJira()) return;

  function today() {
    const d = new Date();

    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0')
    ].join('-');
  }

  function currentMonth() {
    return today().slice(0, 7);
  }

  function isWidgetMinimized() {
    return localStorage.getItem(WIDGET_STATE_KEY) === 'true';
	}

	function setWidgetMinimized(minimized) {
		localStorage.setItem(WIDGET_STATE_KEY, minimized ? 'true' : 'false');
		renderWidget();
	}

  // ------------------------------------------------------------------
  // CUSTOM SCROLLABLE POPUP
  // ------------------------------------------------------------------

  function showReportPopup(title, content, actionButtons = []) {
    // Remove any previously opened popup.
    document.getElementById(POPUP_ID)?.remove();

    const reportText = String(content ?? '');

    const overlay = document.createElement('div');
    overlay.id = POPUP_ID;

    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '2147483647',
      background: 'rgba(0,0,0,0.65)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
      boxSizing: 'border-box'
    });

    const modal = document.createElement('div');

    Object.assign(modal.style, {
      width: 'min(850px, 96vw)',
      maxHeight: '90vh',
      background: '#ffffff',
      color: '#222222',
      borderRadius: '10px',
      boxShadow: '0 8px 35px rgba(0,0,0,0.35)',
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      fontFamily: 'Arial,sans-serif'
    });

    // Header
    const header = document.createElement('div');

    Object.assign(header.style, {
      padding: '15px 18px',
      borderBottom: '1px solid #dddddd',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '12px',
      flexShrink: '0'
    });

    const heading = document.createElement('strong');
    heading.textContent = title;

    Object.assign(heading.style, {
      fontSize: '16px',
      overflowWrap: 'anywhere'
    });

    const closeButton = document.createElement('button');
    closeButton.textContent = '✕';
    closeButton.title = 'Close';

    Object.assign(closeButton.style, {
      border: 'none',
      background: 'transparent',
      fontSize: '22px',
      cursor: 'pointer',
      color: '#555555',
      flexShrink: '0'
    });

    header.append(heading, closeButton);

    // Scrollable content
    const body = document.createElement('pre');
    body.textContent = reportText;

    Object.assign(body.style, {
      margin: '0',
      padding: '18px',
      overflowY: 'auto',
      overflowX: 'auto',
      maxHeight: '70vh',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
      wordBreak: 'break-word',
      fontSize: '13px',
      lineHeight: '1.6',
      fontFamily: 'Consolas,monospace',
      color: '#222222',
      userSelect: 'text'
    });

    // Footer
    const footer = document.createElement('div');

    Object.assign(footer.style, {
      padding: '12px 18px',
      borderTop: '1px solid #dddddd',
      display: 'flex',
      justifyContent: 'flex-end',
      gap: '10px',
      flexShrink: '0'
    });

    function createPopupButton(label) {
      const button = document.createElement('button');
      button.textContent = label;

      Object.assign(button.style, {
        padding: '8px 16px',
        border: '1px solid #cccccc',
        borderRadius: '5px',
        background: '#f5f5f5',
        color: '#222222',
        cursor: 'pointer',
        fontSize: '13px'
      });

      return button;
    }

    const copyButton = createPopupButton('Copy Full Report');
    const footerCloseButton = createPopupButton('Close');

    function closePopup() {
      overlay.remove();
      document.removeEventListener('keydown', handleEscape);
    }

    function handleEscape(event) {
      if (event.key === 'Escape') {
        closePopup();
      }
    }

    closeButton.addEventListener('click', closePopup);
    footerCloseButton.addEventListener('click', closePopup);

    // Copy the entire report, not just visible content.
    copyButton.addEventListener('click', async () => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(reportText);
        } else {
          throw new Error('Clipboard API unavailable');
        }

        copyButton.textContent = 'Copied!';
      } catch {
        const textarea = document.createElement('textarea');
        textarea.value = reportText;

        Object.assign(textarea.style, {
          position: 'fixed',
          left: '-9999px',
          top: '0',
          opacity: '0'
        });

        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();

        try {
          const successful = document.execCommand('copy');

          copyButton.textContent = successful
            ? 'Copied!'
            : 'Copy failed';
        } catch {
          copyButton.textContent = 'Copy failed';
        }

        textarea.remove();
      }

      setTimeout(() => {
        if (copyButton.isConnected) {
          copyButton.textContent = 'Copy Full Report';
        }
      }, 2000);
    });

    // Close when clicking outside the modal.
    overlay.addEventListener('click', event => {
	      if (event.target === overlay) {
        closePopup();
      }
    });

    document.addEventListener('keydown', handleEscape);

		// Add custom action buttons before Copy and Close.
	for (const action of actionButtons) {
	  const button = createPopupButton(action.label);

	  if (action.primary) {
		button.style.background = '#1769aa';
		button.style.color = '#fff';
		button.style.borderColor = '#1769aa';
		button.style.fontWeight = 'bold';
	  }

	  button.addEventListener('click', () => {
		action.onClick(button);
	  });

	  footer.appendChild(button);
	}

	footer.append(copyButton, footerCloseButton);
    modal.append(header, body, footer);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  // ------------------------------------------------------------------
  // LOCAL STORAGE
  // ------------------------------------------------------------------

  function load() {
    try {
      return JSON.parse(localStorage.getItem(STORE)) || {};
    } catch {
      return {};
    }
  }

  function loadPushHistory() {
    try {
      return JSON.parse(localStorage.getItem(PUSH_STORE)) || {};
    } catch {
      return {};
    }
  }

  function savePushHistory(history) {
    localStorage.setItem(PUSH_STORE, JSON.stringify(history));
  }

  let data = load();
  let currentKey = null;
  let lastUrl = '';
  let lastActivity = Date.now();
  let lastTick = Date.now();
  let lastDay = today();
  let selectedMonth = currentMonth();
  let pushInProgress = false;

  function refreshData() {
    data = load();
  }

  function save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(data));
    } catch (e) {
      console.warn('Jira tracker could not save data:', e);
    }
  }

  // ------------------------------------------------------------------
  // JIRA ISSUE DETECTION
  // ------------------------------------------------------------------

  function getIssueKey() {
    const text = location.pathname + ' ' + location.search;

    const patterns = [
      /\/browse\/([A-Z][A-Z0-9_]+-\d+)/i,
      /\/issues\/([A-Z][A-Z0-9_]+-\d+)/i,
      /selectedIssue=([A-Z][A-Z0-9_]+-\d+)/i
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);

      if (match) {
        return match[1].toUpperCase();
      }
    }

    return null;
  }

  function dayData(date = today()) {
    if (!data[date]) {
      data[date] = {};
    }

    return data[date];
  }

  function switchIssue() {
    const url = location.href;
    const key = getIssueKey();

    if (url === lastUrl && key === currentKey) return;

    lastUrl = url;

    if (key !== currentKey) {
      currentKey = key;
      lastActivity = Date.now();

      if (key) {
        refreshData();

        const issues = dayData();

        if (!issues[key]) {
          issues[key] = {
            seconds: 0,
            visits: 0,
            lastUrl: url
          };
        }

        issues[key].visits = (issues[key].visits || 0) + 1;
        issues[key].lastUrl = url;

        save();
      }
    }

    renderWidget();
  }

  // ------------------------------------------------------------------
  // TIME FORMATTING
  // ------------------------------------------------------------------

  function formatTime(seconds) {
    const mins = Math.floor((seconds || 0) / 60);
    const hrs = Math.floor(mins / 60);

    return hrs
      ? `${hrs}h ${mins % 60}m`
      : `${mins}m`;
  }
  function formatPendingTime(seconds) {
    const value = Math.max(0, Math.floor(Number(seconds) || 0));

    if (value < 60) {
        return `${value}s`;
    }

    return formatTime(value);
	}

  function activeSeconds(date = today()) {
    refreshData();

    return Object.values(dayData(date))
      .reduce((sum, item) => sum + (item.seconds || 0), 0);
  }

  // ------------------------------------------------------------------
  // MONTHLY DATA
  // ------------------------------------------------------------------

  function getMonthlyRows(month = selectedMonth) {
    refreshData();

    const rows = [];

    for (const [date, issues] of Object.entries(data)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      if (date.slice(0, 7) !== month) continue;

      for (const [key, item] of Object.entries(issues || {})) {
        rows.push({
          date,
          key,
          seconds: item.seconds || 0,
          visits: item.visits || 0,
          lastUrl: item.lastUrl || ''
        });
      }
    }

    return rows.sort((a, b) =>
      b.date.localeCompare(a.date) ||
      b.seconds - a.seconds ||
      a.key.localeCompare(b.key)
    );
  }

  function getMonthOptions() {
    refreshData();

    const months = new Set([currentMonth()]);

    for (const date of Object.keys(data)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        months.add(date.slice(0, 7));
      }
    }

    return [...months].sort().reverse();
  }

  // ------------------------------------------------------------------
  // WIDGET
  // ------------------------------------------------------------------

  function createButton(label, action) {
    const button = document.createElement('button');

    button.textContent = label;

    button.style.cssText =
      'padding:6px 8px;cursor:pointer;border:1px solid #bbb;' +
      'border-radius:5px;background:#f7f7f7;color:#222;font-size:12px;';

    button.addEventListener('click', action);

    return button;
  }

  function renderWidget() {
    if (!document.body) return;

    refreshData();

    let panel = document.getElementById(WIDGET_ID);

    if (!panel) {
      panel = document.createElement('div');
      panel.id = WIDGET_ID;

      panel.style.cssText = `
        position:fixed;
        right:16px;
        bottom:16px;
        z-index:2147483647;
        background:#fff;
        color:#222;
        border:1px solid #bbb;
        border-radius:10px;
        padding:12px;
        width:300px;
        max-height:75vh;
        overflow:auto;
        box-shadow:0 3px 16px #0003;
        font:12px Arial,sans-serif;
      `;

      document.body.appendChild(panel);
    }

    panel.replaceChildren();

	// Minimized mode: show only the floating restore arrow
	if (isWidgetMinimized()) {
    panel.style.cssText = `
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 2147483647;
        width: 38px;
        height: 38px;
        padding: 0;
        margin: 0;
        border: 0;
        border-radius: 50%;
        background: transparent;
        box-shadow: none;
        overflow: visible;
    `;

    const restoreButton = document.createElement('button');
    restoreButton.type = 'button';
    restoreButton.textContent = '↑';
    restoreButton.title = 'Show Jira Activity Tracker';

    restoreButton.style.cssText = `
        width: 38px;
        height: 38px;
        border: 1px solid #16803c;
        border-radius: 50%;
        background: #16803c;
        color: white;
        font: bold 22px Arial;
        cursor: pointer;
        box-shadow: 0 2px 8px #0004;
    `;

    restoreButton.addEventListener('click', event => {
	  event.preventDefault();
	  event.stopPropagation();

	  localStorage.setItem(WIDGET_STATE_KEY, 'false');

	  panel.remove();
	  renderWidget();
	});

    panel.appendChild(restoreButton);
    return;
	}

	// Reset panel styling when restoring from minimized mode.
    panel.style.cssText = `
        position:fixed;
        right:16px;
        bottom:16px;
        z-index:2147483647;
        background:#fff;
        color:#222;
        border:1px solid #bbb;
        border-radius:10px;
        padding:12px;
        width:300px;
        max-height:75vh;
        overflow:auto;
        box-shadow:0 3px 16px #0003;
        font:12px Arial,sans-serif;
    `;

    const heading = document.createElement('div');

	heading.style.cssText =
	  'display:flex;align-items:center;justify-content:space-between;' +
	  'margin-bottom:8px;';

	const headingTitle = document.createElement('b');
	headingTitle.textContent = 'My Jira Activity Tracker';
	headingTitle.style.fontSize = '15px';

	const versionLabel = document.createElement('span');
	versionLabel.textContent = 'v' + TRACKER_VERSION;;
	versionLabel.style.cssText =
	  'font-size:10px;color:#888;font-weight:normal;margin-left:8px;';

	heading.appendChild(headingTitle);
	heading.appendChild(versionLabel);

	panel.appendChild(heading);

   const infoRow = document.createElement('div');

	infoRow.style.cssText = `
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 10px;
	`;

	const status = document.createElement('span');

	status.textContent = currentKey
		? `Current ticket: ${currentKey}`
		: 'No Jira ticket detected';

	status.style.cssText = `
		margin: 0;
		white-space: nowrap;
	`;

	const total = document.createElement('span');

	total.textContent =
		`Today's tracked: ${formatTime(activeSeconds())}`;

	total.style.cssText = `
		margin: 0;
		white-space: nowrap;
		text-align: right;
	`;

	infoRow.appendChild(status);
	infoRow.appendChild(total);

	panel.appendChild(infoRow);

    const monthLabel = document.createElement('label');

    monthLabel.textContent = 'Report month: ';
    monthLabel.style.display = 'block';
    monthLabel.style.marginBottom = '8px';

    const monthSelect = document.createElement('select');

    monthSelect.style.cssText = 'padding:5px;max-width:150px;';

    const months = getMonthOptions();

    if (!months.includes(selectedMonth)) {
      selectedMonth = currentMonth();
    }

    months.forEach(month => {
      const option = document.createElement('option');

      option.value = month;
      option.textContent = month;
      option.selected = month === selectedMonth;

      monthSelect.appendChild(option);
    });

    monthSelect.addEventListener('change', () => {
      selectedMonth = monthSelect.value;
    });

    monthLabel.appendChild(monthSelect);
    panel.appendChild(monthLabel);

    const buttons = document.createElement('div');

    buttons.style.cssText =
      'display:flex;gap:6px;flex-wrap:wrap;';

    buttons.appendChild(createButton('Daily report', showReport));
	buttons.appendChild(createButton('Monthly report', showMonthlyReport));
    //buttons.appendChild(createButton('Hide', () => panel.remove()));
	buttons.appendChild(createButton('↓', () => {setWidgetMinimized(true);}));
	buttons.appendChild(createButton('Custom Daily Push Jira', openPushEditor));

    panel.appendChild(buttons);

    const note = document.createElement('p');

    note.style.cssText = 'color:#666;font-size:8px;';

    note.textContent =
      'Reports combine ticket totals across tabs on this Jira hostname. ' +
      'Only one focused tab should count time at once.';

    panel.appendChild(note);

    const pushSummary = document.createElement('p');

    pushSummary.style.cssText = 'color:#555;font-size:8px;';

    pushSummary.textContent =
	  'Jira push history is stored separately from tracking data. ' +
	  'Minimum new worklog duration: ' +
	  MIN_TIME_THRESHOLD_SECONDS + ' seconds.';

    panel.appendChild(pushSummary);
  }

  // ------------------------------------------------------------------
  // DAILY REPORT
  // ------------------------------------------------------------------

	  function showReport() {
	  refreshData();

	  const date = today();
	  const issues = dayData(date);
	  const history = loadPushHistory();

	  const rows = Object.entries(issues)
		.sort((a, b) => b[1].seconds - a[1].seconds);

		const lines = rows.map(([key, item]) => {
		  const stats = getTicketPushStats(
			date,
			key.toUpperCase(),
			item.seconds || 0,
			history
		  );

		  const canPush =
			ELIGIBLE_TICKET_REGEX.test(key) &&
			stats.automaticPendingSeconds >= MIN_TIME_THRESHOLD_SECONDS;

			const pushSymbol = canPush ? '⬆️' : '';

		  return (
			`${key}: ${formatTime(item.seconds)}` +
			` | Total pushed: ${formatTime(stats.totalPushedSeconds)}` +
			` | New tracked: ${formatTime(stats.automaticPendingSeconds)} ${pushSymbol}` +
			` | ${item.visits || 0} visits`
		  );
		});

	  const totalTracked = activeSeconds(date);

	  const totalPushed = rows.reduce((sum, [key, item]) => {
		const stats = getTicketPushStats(
		  date,
		  key.toUpperCase(),
		  item.seconds || 0,
		  history
		);
		return sum + stats.totalPushedSeconds;
	  }, 0);

	  const totalPending = rows.reduce((sum, [key, item]) => {
		const stats = getTicketPushStats(
		  date,
		  key.toUpperCase(),
		  item.seconds || 0,
		  history
		);
		return sum + stats.automaticPendingSeconds;
	  }, 0);

	  const report =
		`Jira Daily Report — ${date}\n\n` +
		(lines.join('\n') || 'No activity recorded yet') +
		`\n\nTotal tracked: ${formatTime(totalTracked)}` +
		`\nTotal pushed: ${formatTime(totalPushed)}` +
		`\nNew tracked since last push: ${formatTime(totalPending)}` +
		'\n\nTime is an estimate of active Jira-tab time.';

		showReportPopup('Jira Daily Report', report, [
		  {
			label: 'Push Daily Log to Jira',
			primary: true,
			onClick: button => pushDailyLog(button)
		  },
		  {
			label: 'Export Daily CSV',
			onClick: () => exportCSV()
		  }
		]);
	}

  // ------------------------------------------------------------------
  // CSV EXPORT
  // ------------------------------------------------------------------

  function toCSV(rows) {
    return rows.map(row =>
      row.map(value =>
        '"' + String(value ?? '').replace(/"/g, '""') + '"'
      ).join(',')
    ).join('\r\n');
  }

  function downloadCSV(rows, filename) {
    const blob = new Blob(['\uFEFF' + toCSV(rows)], {
      type: 'text/csv;charset=utf-8;'
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ------------------------------------------------------------------
  // DAILY CSV
  // ------------------------------------------------------------------

  function exportCSV() {
    refreshData();

    const issues = dayData();

    const rows = [
      [
        'Date',
        'Jira Ticket',
        'Tracked Seconds',
        'Tracked Time',
        'Visits',
        'Last Issue URL'
      ]
    ];

    for (const [key, item] of Object.entries(issues)) {
      rows.push([
        today(),
        key,
        item.seconds || 0,
        formatTime(item.seconds),
        item.visits || 0,
        item.lastUrl || ''
      ]);
    }

    rows.push([
      today(),
      'TOTAL',
      activeSeconds(),
      formatTime(activeSeconds()),
      '',
      ''
    ]);

    downloadCSV(rows, `jira-activity-${today()}.csv`);
  }

  // ------------------------------------------------------------------
  // MONTHLY REPORT
  // ------------------------------------------------------------------

	  function showMonthlyReport() {
	  const rows = getMonthlyRows();
	  const history = loadPushHistory();

	  const lines = rows.map(item => {
		const stats = getTicketPushStats(
		  item.date,
		  item.key.toUpperCase(),
		  item.seconds || 0,
		  history
		);

		const canPush =
			ELIGIBLE_TICKET_REGEX.test(item.key) &&
			stats.automaticPendingSeconds >= MIN_TIME_THRESHOLD_SECONDS;

		const pushSymbol = canPush ? '⬆️' : '';

		return (
		  `${item.date} | ${item.key}: ${formatTime(item.seconds)}` +
		  ` | Total pushed: ${formatTime(stats.totalPushedSeconds)}` +
		  ` | New tracked: ${formatTime(stats.automaticPendingSeconds)} ${pushSymbol}` +
		  ` | ${item.visits} visits`
		);
	  });

	  const totalTracked = rows.reduce(
		(sum, item) => sum + item.seconds, 0
	  );

	  const totalPushed = rows.reduce((sum, item) => {
		const stats = getTicketPushStats(
		  item.date,
		  item.key.toUpperCase(),
		  item.seconds || 0,
		  history
		);
		return sum + stats.totalPushedSeconds;
	  }, 0);

	  const totalPending = rows.reduce((sum, item) => {
		const stats = getTicketPushStats(
		  item.date,
		  item.key.toUpperCase(),
		  item.seconds || 0,
		  history
		);
		return sum + stats.automaticPendingSeconds;
	  }, 0);

	  const totalVisits = rows.reduce(
		(sum, item) => sum + item.visits, 0
	  );

	  const report =
		`Jira Monthly Report — ${selectedMonth}\n\n` +
		(lines.join('\n') || 'No activity recorded for this month') +
		`\n\nTotal tracked: ${formatTime(totalTracked)}` +
		`\nTotal pushed: ${formatTime(totalPushed)}` +
		`\nNew tracked since last push: ${formatTime(totalPending)}` +
		`\nTotal visits: ${totalVisits}` +
		'\n\nTime is an estimate of active Jira-tab time.';

		showReportPopup('Jira Monthly Report', report, [
		  {
			label: 'Push Monthly Log to Jira',
			primary: true,
			onClick: button => pushMonthlyLog(button)
		  },
		  {
			label: 'Export Monthly CSV',
			onClick: () => exportMonthlyCSV()
		  }
		]);
	}

  // ------------------------------------------------------------------
  // Montlylog Automatic
  // ------------------------------------------------------------------

		async function pushMonthlyLog(button) {
	  if (pushInProgress) {
		showReportPopup(
		  'Jira Push',
		  'A Jira push is already running in this tab.'
		);
		return;
	  }

	  if (!getJiraCredentials()) {
		showReportPopup(
		  'Jira Configuration',
		  'Jira credentials are missing.\n\n' +
		  'Please configure JIRA_EMAIL and JIRA_API_TOKEN in the userscript.'
		);
		return;
	  }

	  refreshData();

	  const month = selectedMonth;
	  const history = loadPushHistory();

	  const monthlyRows = getMonthlyRows(month);

	  const rowsToPush = [];
	  const skipped = [];

	  for (const item of monthlyRows) {
		if (!ELIGIBLE_TICKET_REGEX.test(item.key)) {
		  continue;
		}

		const ticket = item.key.toUpperCase();

		const trackedSeconds = Math.floor(
		  Number(item.seconds) || 0
		);

		if (trackedSeconds <= 0) {
		  continue;
		}

		const stats = getTicketPushStats(
		  item.date,
		  ticket,
		  trackedSeconds,
		  history
		);

		const pendingSeconds = stats.automaticPendingSeconds;

		if (pendingSeconds <= 0) {
		  skipped.push(
			`${item.date} | ${ticket}: No new automatic time to push`
		  );
		  continue;
		}

		if (pendingSeconds < MIN_TIME_THRESHOLD_SECONDS) {
		  skipped.push(
			`${item.date} | ${ticket}: ${formatPendingTime(pendingSeconds)} pending, below minimum threshold`
		  );
		  continue;
		}

		rowsToPush.push({
		  date: item.date,

		  ticket: {
			ticket,
			trackedSeconds: stats.trackedSeconds
		  },

		  pushSeconds: pendingSeconds,

		  comment: {
			value: JIRA_WORKLOG_COMMENT
		  }
		});
	  }

	  if (rowsToPush.length === 0) {
		const report =
		  `Jira Monthly Log Push — ${month}\n\n` +
		  'No eligible new automatic worklogs to push.\n\n' +
		  (
			skipped.join('\n') ||
			'No ${ELIGIBLE_TICKET_PROJECTS.join(' / ')} ticket activity found for this month.'
		  );

		showReportPopup('Jira Monthly Log Push', report);
		return;
	  }

	  if (button) {
		button.disabled = true;
		button.textContent = 'Pushing...';
		button.style.opacity = '0.6';
		button.style.cursor = 'wait';
	  }

	  try {
		const results = await executePushRows(
		  month + '-01',
		  rowsToPush,
		  'monthly'
		);

		const pushed = results.filter(
		  result => result.status === 'pushed'
		);

		const failed = results.filter(
		  result => result.status === 'failed'
		);

		const lines = [];

		for (const result of pushed) {
		  lines.push(
			`${result.date} | ${result.ticket}: SUCCESS - pushed ${formatTime(result.seconds)}` +
			` | Total pushed: ${formatTime(result.totalPushedSeconds)} ✅`
		  );
		}

		for (const result of failed) {
		  lines.push(
			`${result.date} | ${result.ticket}: FAILED - ${result.error}`
		  );
		}

		lines.push(...skipped);

		const totalPushedSeconds = pushed.reduce(
		  (sum, result) => sum + result.seconds,
		  0
		);

		const report =
		  `Jira Monthly Log Push — ${month}\n\n` +
		  (
			lines.join('\n') ||
			'No worklogs were processed.'
		  ) +
		  `\n\nSuccessful worklogs: ${pushed.length}` +
		  `\nFailed worklogs: ${failed.length}` +
		  `\nSkipped: ${skipped.length}` +
		  `\nTotal time pushed: ${formatTime(totalPushedSeconds)}`;

		showReportPopup(
		  'Jira Monthly Log Push Result',
		  report
		);

	  } catch (error) {
		showReportPopup(
		  'Jira Monthly Push Failed',
		  `Jira monthly push failed:\n\n${error.message}`
		);
	  }
	}

  // ------------------------------------------------------------------
  // MONTHLY CSV
  // ------------------------------------------------------------------

  function exportMonthlyCSV() {
    const monthlyRows = getMonthlyRows();

    const rows = [[
      'Date',
      'Month',
      'Jira Ticket',
      'Tracked Seconds',
      'Tracked Time',
      'Visits',
      'Last Issue URL'
    ]];

    for (const item of monthlyRows) {
      rows.push([
        item.date,
        selectedMonth,
        item.key,
        item.seconds,
        formatTime(item.seconds),
        item.visits,
        item.lastUrl
      ]);
    }

    const totalSeconds = monthlyRows.reduce(
      (sum, item) => sum + item.seconds, 0
    );

    const totalVisits = monthlyRows.reduce(
      (sum, item) => sum + item.visits, 0
    );

    rows.push([
      '',
      selectedMonth,
      'TOTAL',
      totalSeconds,
      formatTime(totalSeconds),
      totalVisits,
      ''
    ]);

    downloadCSV(
      rows,
      `jira-monthly-report-${selectedMonth}.csv`
    );
  }

  // ------------------------------------------------------------------
    // JIRA AUTHENTICATION
  // ------------------------------------------------------------------

  function getJiraCredentials() {
    const email = JIRA_EMAIL.trim();
    const token = JIRA_API_TOKEN.trim();

    if (!email || !token) {
      return null;
    }

    return { email, token };
  }

  // Keep the working fetch-based Jira request implementation.
  function jiraRequest(method, path, body) {
    const credentials = getJiraCredentials();

    if (!credentials) {
      return Promise.reject(new Error('Missing Jira credentials.'));
    }

    const authorization = btoa(
      `${credentials.email}:${credentials.token}`
    );

    const requestUrl = JIRA_API_BASE + path;
    const requestBody = body ? JSON.stringify(body) : undefined;

    console.log('[Jira Tracker] Sending request:', {
      method,
      url: requestUrl,
      body: requestBody
    });

    console.log('[Jira Tracker] Final outgoing body:', requestBody);

    return fetch(requestUrl, {
      method,
      credentials: 'omit',
      headers: {
        Authorization: `Basic ${authorization}`,
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: requestBody
    }).then(async response => {
      const responseText = await response.text();

      console.log('[Jira Tracker] Jira response:', {
        status: response.status,
        url: response.url,
        responseText
      });

      if (!response.ok) {
        throw new Error(
          `Jira API ${response.status}: ${responseText}`
        );
      }

      return responseText ? JSON.parse(responseText) : {};
    });
  }

  // ------------------------------------------------------------------
  // PUSH HISTORY AND DUPLICATE PROTECTION
  // ------------------------------------------------------------------

  function pushHistoryKey(date, ticket) {
    return `${date}|${ticket}`;
  }

  function readPushLock() {
    try {
      return JSON.parse(
        localStorage.getItem(PUSH_LOCK_KEY) || 'null'
      );
    } catch {
      return null;
    }
  }

  function acquirePushLock() {
    const now = Date.now();
    const existing = readPushLock();

    if (
      existing &&
      existing.expiresAt > now &&
      existing.tabId !== TAB_ID
    ) {
      return false;
    }

    localStorage.setItem(PUSH_LOCK_KEY, JSON.stringify({
      tabId: TAB_ID,
      expiresAt: now + 120000
    }));

    return readPushLock()?.tabId === TAB_ID;
  }

  function releasePushLock() {
    const lock = readPushLock();

    if (lock?.tabId === TAB_ID) {
      localStorage.removeItem(PUSH_LOCK_KEY);
    }
  }

  function makePushMarker(date, ticket, seconds) {
    // Unique marker for every successful push attempt, including repeated manual pushes.
    return `JAT-PUSH:${date}:${ticket}:${seconds}:${Date.now()}`;
  }

  // ------------------------------------------------------------------
  // WORKLOG DATE AND PAYLOAD
  // ------------------------------------------------------------------

  function getLocalDateTimeForWorklog(date) {
    const [year, month, day] = date.split('-').map(Number);

    const d = new Date(year, month - 1, day, 12, 0, 0);

    const pad = value => String(value).padStart(2, '0');

    const offsetMinutes = -d.getTimezoneOffset();
    const sign = offsetMinutes >= 0 ? '+' : '-';
    const absOffset = Math.abs(offsetMinutes);

    const offsetHours = pad(Math.floor(absOffset / 60));
    const offsetRemainder = pad(absOffset % 60);

    return (
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
      `T${pad(d.getHours())}:${pad(d.getMinutes())}:00.000` +
      `${sign}${offsetHours}${offsetRemainder}`
    );
  }

  function makeWorklogPayload(date, seconds, marker, commentText) {
    const finalComment = `${String(commentText || JIRA_WORKLOG_COMMENT).trim()} ${marker}`.trim();

    return {
      timeSpentSeconds: Math.floor(Number(seconds)),
      started: getLocalDateTimeForWorklog(date),
      comment: {
        type: 'doc',
        version: 1,
        content: [{
          type: 'paragraph',
          content: [{
            type: 'text',
            text: finalComment
          }]
        }]
      }
    };
  }

  // ------------------------------------------------------------------
  // PUSH HISTORY AND PER-PUSH OVERRIDES
  //
  // pushedSeconds / totalPushedSeconds = total time successfully sent to Jira.
  // autoTrackedSecondsAtLastPush = automatic tracking snapshot at the last
  // successful push (whether that push used automatic or manual time).
  //
  // This separation means a manual override affects only that push. It does
  // not change automatic tracking or cause the next automatic push to be
  // suppressed by the manually entered duration.
  // ------------------------------------------------------------------

	  function getPushRecord(date, ticket, history = loadPushHistory()) {
	  const record = history[pushHistoryKey(date, ticket)] || {};
	  const legacyPushed = Math.max(
		0,
		Math.floor(Number(record.pushedSeconds) || 0)
	  );

	  return {
		totalPushedSeconds: Math.max(
		  0,
		  Math.floor(Number(record.totalPushedSeconds ?? record.pushedSeconds) || 0)
		),

		// New baseline: only Daily and Monthly automatic pushes count.
		autoPushedSeconds: Math.max(
		  0,
		  Math.floor(Number(record.autoPushedSeconds) || 0)
		),

		worklogIds: Array.isArray(record.worklogIds)
		  ? record.worklogIds
		  : [],

		lastPushedAt: record.lastPushedAt || null,
		legacyPushedSeconds: legacyPushed
	  };
	}

	function getTicketPushStats(
	  date,
	  ticket,
	  trackedSeconds,
	  history = loadPushHistory()
	) {
	  const record = getPushRecord(date, ticket, history);
	  const tracked = Math.max(
		0,
		Math.floor(Number(trackedSeconds) || 0)
	  );

	  const automaticPending = Math.max(
		0,
		tracked - record.autoPushedSeconds
	  );

	  return {
		trackedSeconds: tracked,
		totalPushedSeconds: record.totalPushedSeconds,
		differenceSeconds: tracked - record.totalPushedSeconds,
		automaticPendingSeconds: automaticPending,
		autoPushedSeconds: record.autoPushedSeconds
	  };
	}

	  async function pushOneTicket(
	  date,
	  ticket,
	  trackedSeconds,
	  pushSeconds,
	  commentText,
	  pushMode = 'advanced'
	) {
	  const history = loadPushHistory();
	  const key = pushHistoryKey(date, ticket);
	  const record = getPushRecord(date, ticket, history);

	  const amount = Math.max(
		0,
		Math.floor(Number(pushSeconds) || 0)
	  );

	  const tracked = Math.max(
		0,
		Math.floor(Number(trackedSeconds) || 0)
	  );

	  if (amount < MIN_TIME_THRESHOLD_SECONDS) {
		return {
		  status: 'below-threshold',
		  ticket,
		  trackedSeconds: tracked,
		  pushedTotalSeconds: record.totalPushedSeconds,
		  pushSeconds: amount
		};
	  }

	  const marker = makePushMarker(date, ticket, amount);
	  const payload = makeWorklogPayload(
		date,
		amount,
		marker,
		commentText
	  );

	  if (
		!Number.isFinite(payload.timeSpentSeconds) ||
		payload.timeSpentSeconds < MIN_TIME_THRESHOLD_SECONDS
	  ) {
		throw new Error(
		  `Invalid worklog duration: ${payload.timeSpentSeconds}`
		);
	  }

	  console.log(
		'[Jira Tracker] Payload verification:',
		JSON.stringify(payload, null, 2)
	  );

	  const created = await jiraRequest(
		'POST',
		`/issue/${encodeURIComponent(ticket)}/worklog`,
		payload
	  );

	  if (!created || !created.id) {
		throw new Error(
		  'Jira did not return a worklog ID. Push history was not updated.'
		);
	  }

	  // Update total pushed only after Jira confirms success.
	  const updatedTotal = record.totalPushedSeconds + amount;

	  // Only Daily and Monthly automatic pushes affect this baseline.
	  // Advanced Push is deliberately excluded.
	  const updatedAutoPushed =
		pushMode === 'daily' || pushMode === 'monthly'
		  ? record.autoPushedSeconds + amount
		  : record.autoPushedSeconds;

	  history[key] = {
		totalPushedSeconds: updatedTotal,
		pushedSeconds: updatedTotal,

		autoPushedSeconds: updatedAutoPushed,

		// Retain the old field for backward compatibility.
		autoTrackedSecondsAtLastPush:
		  record.autoTrackedSecondsAtLastPush || 0,

		worklogIds: [
		  ...new Set([
			...record.worklogIds,
			String(created.id)
		  ])
		],

		lastPushedAt: new Date().toISOString()
	  };

	  savePushHistory(history);

	  return {
		status: 'pushed',
		date,
		ticket,
		seconds: amount,
		trackedSeconds: tracked,
		totalPushedSeconds: updatedTotal,
		worklogId: created.id
	  };
	}

  function createEditorButton(label, primary = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.style.cssText =
      `padding:9px 14px;border:1px solid ${primary ? '#1769aa' : '#bbb'};` +
      `border-radius:6px;background:${primary ? '#1769aa' : '#f7f7f7'};` +
      `color:${primary ? '#fff' : '#222'};cursor:pointer;font-size:13px;font-weight:600;`;
    return button;
  }

  function openPushEditor() {
    if (pushInProgress) {
      showReportPopup('Jira Push', 'A Jira push is already running in this tab.');
      return;
    }

    if (!getJiraCredentials()) {
      showReportPopup(
        'Jira Configuration',
        'Jira credentials are missing.\n\nPlease configure JIRA_EMAIL and JIRA_API_TOKEN in the userscript.'
      );
      return;
    }

    refreshData();
    const date = today();
    const issues = dayData(date);
    const history = loadPushHistory();

    const tickets = Object.entries(issues)
      .filter(([ticket, item]) =>  ELIGIBLE_TICKET_REGEX.test(ticket) &&  Number(item.seconds || 0) > 0)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([ticket, item]) => {
        const stats = getTicketPushStats(date, ticket.toUpperCase(), item.seconds, history);
        return { ticket: ticket.toUpperCase(), ...stats };
      });

    if (!tickets.length) {
		showReportPopup('Jira Daily Log Push',`No tracked ${ELIGIBLE_TICKET_PROJECTS.join(' / ')} ticket activity found for ${date}.`);
      return;
    }

    document.getElementById(POPUP_ID)?.remove();

    const overlay = document.createElement('div');
    overlay.id = POPUP_ID;
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.65);' +
      'display:flex;align-items:center;justify-content:center;padding:14px;box-sizing:border-box;';

    const modal = document.createElement('div');
    modal.style.cssText =
      'width:min(1050px,98vw);max-height:94vh;background:#fff;color:#222;border-radius:10px;' +
      'box-shadow:0 8px 35px #0006;display:flex;flex-direction:column;overflow:hidden;' +
      'font:13px Arial,sans-serif;';

    const header = document.createElement('div');
    header.style.cssText =
      'padding:15px 18px;border-bottom:1px solid #ddd;display:flex;justify-content:space-between;' +
      'align-items:center;gap:12px;flex-shrink:0;';

    const title = document.createElement('strong');
    title.textContent = `Push Daily Log to Jira — ${date}`;
    title.style.fontSize = '16px';

    const close = createEditorButton('✕');
    close.title = 'Close';

    const body = document.createElement('div');
    body.style.cssText = 'padding:14px 18px;overflow:auto;display:flex;flex-direction:column;gap:12px;';

    const intro = document.createElement('div');
    intro.style.cssText = 'color:#555;line-height:1.5;';
    intro.textContent =
      'Leave hours and minutes empty to push newly tracked time. Enter a value to override only this push. ' +
      'Automatic tracking is never modified.';
    body.appendChild(intro);

    const rows = [];

	   function makeMetric(label, value, color) {
	  const wrap = document.createElement('div');

	  wrap.style.cssText =
		'min-width:0;flex:1;overflow-wrap:anywhere;';

	  const caption = document.createElement('div');
	  caption.textContent = label;
	  caption.style.cssText =
		'font-size:11px;color:#666;margin-bottom:4px;';

	  const number = document.createElement('strong');
	  number.textContent = value;
	  number.style.cssText =
		`font-size:15px;color:${color || '#222'};`;

	  wrap.append(caption, number);

	  return { wrap, number };
	}

    function refreshRow(row) {
      const h = row.hours.value.trim();
      const m = row.minutes.value.trim();
      const hasManual = h !== '' || m !== '';
      const manualSeconds = (Math.max(0, Number(h) || 0) * 3600) +
        (Math.max(0, Number(m) || 0) * 60);
      const pushSeconds = hasManual ? Math.floor(manualSeconds) : row.ticket.automaticPendingSeconds;
	  const exceedsLimit = hasManual && manualSeconds > MAX_MANUAL_DAILY_SECONDS;
		row.manualTimeInvalid = exceedsLimit;
		const validationMessage = exceedsLimit
		  ? 'Maximum allowed manual time is 8 hours per ticket per day.'
		  : '';

		row.hours.setCustomValidity(validationMessage);
		row.minutes.setCustomValidity(validationMessage);

      row.currentPush.textContent = exceedsLimit
		  ? 'Exceeds 8-hour limit'
		  : hasManual
			? `${formatTime(pushSeconds)} (manual)`
			: `${formatTime(pushSeconds)} (automatic)`;
		row.currentPush.style.color = exceedsLimit ? '#b42318' : '#222';

      row.mode.textContent = hasManual
        ? 'Manual override for this push'
        : 'Automatic: newly tracked time only';
      row.mode.style.color = hasManual ? '#9a5b00' : '#287a3d';
      row.pushSeconds = pushSeconds;
      row.hasManual = hasManual;
    }

    for (const ticket of tickets) {
      const card = document.createElement('section');
      card.style.cssText = 'border:1px solid #d8d8d8;border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:10px;';

      // ROW 1: Ticket, four metrics, checkbox at the end.
	const top = document.createElement('div');

	top.style.cssText =
	  'display:grid;' +
	  'grid-template-columns:90px repeat(4,minmax(0,1fr)) auto;' +
	  'align-items:center;' +
	  'gap:12px;' +
	  'padding:8px 0;' +
	  'border-bottom:1px solid #eee;';

	const ticketTitle = document.createElement('strong');
	ticketTitle.textContent = ticket.ticket;
	ticketTitle.style.cssText =
	  'font-size:15px;white-space:nowrap;';

	const trackedMetric = makeMetric(
	  'Actual tracked',
	  formatTime(ticket.trackedSeconds)
	);

	const pushedMetric = makeMetric(
	  'Total pushed to Jira',
	  formatTime(ticket.totalPushedSeconds)
	);

	const diffMetric = makeMetric(
	  'Difference (tracked − pushed)',
	  `${ticket.differenceSeconds < 0 ? '−' : ''}${formatTime(Math.abs(ticket.differenceSeconds))}`,
	  ticket.differenceSeconds < 0 ? '#b42318' : '#287a3d'
	);

	const pendingMetric = makeMetric(
	  'New tracked since last push',
	  formatTime(ticket.automaticPendingSeconds)
	);

	const selectedLabel = document.createElement('label');

	selectedLabel.style.cssText =
	  'display:flex;align-items:center;gap:6px;' +
	  'color:#444;white-space:nowrap;font-size:11px;';

	const selected = document.createElement('input');
	selected.type = 'checkbox';
	selected.checked =
	  ticket.automaticPendingSeconds >= MIN_TIME_THRESHOLD_SECONDS;

	selectedLabel.append(
	  selected,
	  document.createTextNode('Include in this push')
	);

	top.append(
	  ticketTitle,
	  trackedMetric.wrap,
	  pushedMetric.wrap,
	  diffMetric.wrap,
	  pendingMetric.wrap,
	  selectedLabel
	);

      const controls = document.createElement('div');
	controls.style.cssText =
	  'display:grid;' +
	  'grid-template-columns:75px 75px minmax(180px,1fr) minmax(260px,2fr);' +
	  'gap:10px;' +
	  'align-items:end;';

      function labeledInput(labelText, placeholder) {
        const wrap = document.createElement('label');
        wrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;font-size:11px;color:#555;';
        const label = document.createElement('span');
        label.textContent = labelText;
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '0';
        input.step = '1';
        input.placeholder = placeholder;
        input.style.cssText =
  'width:65px;max-width:65px;box-sizing:border-box;' +
  'padding:7px;border:1px solid #bbb;' +
  'border-radius:5px;font-size:13px;';
        wrap.append(label, input);
        return { wrap, input };
      }

      const hours = labeledInput('Manual hours', 'Auto');
      const minutes = labeledInput('Manual minutes', 'Auto');
      controls.append(hours.wrap, minutes.wrap);

      const currentWrap = document.createElement('div');
      currentWrap.style.cssText = 'min-width:180px;display:flex;flex-direction:column;gap:4px;';
      const currentLabel = document.createElement('span');
      currentLabel.textContent = 'This push will submit';
      currentLabel.style.cssText = 'font-size:11px;color:#555;';
      const currentPush = document.createElement('strong');
      currentPush.style.cssText = 'font-size:15px;';
      const mode = document.createElement('span');
      mode.style.cssText = 'font-size:11px;';
      currentWrap.append(currentLabel, currentPush, mode);
      controls.appendChild(currentWrap);

      const commentLabel = document.createElement('label');
      commentLabel.style.cssText = 'display:flex;flex-direction:column;gap:5px;';
      const commentCaption = document.createElement('span');
      commentCaption.textContent = 'Jira worklog comment';
      commentCaption.style.cssText = 'font-size:11px;color:#555;';
      const comment = document.createElement('textarea');
      comment.value = JIRA_WORKLOG_COMMENT;
      comment.rows = 2;
      comment.style.cssText = 'width:100%;box-sizing:border-box;padding:8px;border:1px solid #bbb;border-radius:5px;font:13px Arial,sans-serif;resize:vertical;';
      commentLabel.append(commentCaption, comment);

      controls.appendChild(commentLabel);
		card.append(top, controls);
		body.appendChild(card);

      const row = {
        ticket,
        selected,
        hours: hours.input,
        minutes: minutes.input,
        comment,
        currentPush,
        mode,
        pushSeconds: ticket.automaticPendingSeconds,
        hasManual: false
      };
		function handleManualTimeChange() {
		  refreshRow(row);

		  // Automatically include the ticket when a manual value is entered.
		  // If both fields are cleared, fall back to the automatic threshold.
		  selected.checked = row.hasManual ||
			ticket.automaticPendingSeconds >= MIN_TIME_THRESHOLD_SECONDS;
		}

		hours.input.addEventListener('input', handleManualTimeChange);
		minutes.input.addEventListener('input', handleManualTimeChange);

		refreshRow(row);
      rows.push(row);
    }

    const footer = document.createElement('div');
    footer.style.cssText =
      'padding:12px 18px;border-top:1px solid #ddd;display:flex;justify-content:space-between;' +
      'align-items:center;gap:10px;flex-wrap:wrap;flex-shrink:0;';

    const footerNote = document.createElement('span');
    footerNote.style.cssText = 'font-size:11px;color:#666;';
    footerNote.textContent = `Minimum worklog: ${MIN_TIME_THRESHOLD_SECONDS} seconds. Successful pushes are recorded separately.`;

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;';
    const cancel = createEditorButton('Cancel');
    const push = createEditorButton('Push selected worklogs', true);
    actions.append(cancel, push);
    footer.append(footerNote, actions);
    header.append(title, close);
    modal.append(header, body, footer);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    function closeEditor() {
      overlay.remove();
      document.removeEventListener('keydown', onEscape);
    }

    function onEscape(event) {
      if (event.key === 'Escape') closeEditor();
    }

    close.addEventListener('click', closeEditor);
    cancel.addEventListener('click', closeEditor);
    overlay.addEventListener('click', event => {
      if (event.target === overlay) closeEditor();
    });
	    document.addEventListener('keydown', onEscape);

    push.addEventListener('click', async () => {
      const selectedRows = rows.filter(row => row.selected.checked);
      if (!selectedRows.length) {
        alert('Select at least one ticket to push.');
        return;
      }

	  // Validate combined manual hours + minutes for every selected ticket.
		const invalidManual = selectedRows.find(row => {
		  if (!row.hasManual) return false;

		  const hours = Number(row.hours.value) || 0;
		  const minutes = Number(row.minutes.value) || 0;

		  const totalSeconds = (hours * 3600) + (minutes * 60);

		  return (
			!Number.isFinite(totalSeconds) ||
			totalSeconds > MAX_MANUAL_DAILY_SECONDS
		  );
		});

		if (invalidManual) {
		  alert(
			`${invalidManual.ticket.ticket}: Maximum allowed manual time per ticket per day is 8 hours.`
		  );

		  invalidManual.hours.focus();
		  return;
		}

      const invalid = selectedRows.find(row =>
        !Number.isFinite(row.pushSeconds) || row.pushSeconds < 0
      );
      if (invalid) {
        alert(`Invalid push duration for ${invalid.ticket.ticket}.`);
        return;
      }

      const belowThreshold = selectedRows.filter(row =>
        row.pushSeconds > 0 && row.pushSeconds < MIN_TIME_THRESHOLD_SECONDS
      );
      if (belowThreshold.length) {
        alert(
          `The following durations are below the ${MIN_TIME_THRESHOLD_SECONDS}-second minimum:\n` +
          belowThreshold.map(row => row.ticket.ticket).join(', ')
        );
        return;
      }

      const ready = selectedRows.filter(row => row.pushSeconds >= MIN_TIME_THRESHOLD_SECONDS);
      if (!ready.length) {
        alert('There is no time of at least 60 seconds to push. Enter a manual duration or wait for more tracked time.');
        return;
      }

      push.disabled = true;
      cancel.disabled = true;
      close.disabled = true;
      push.textContent = 'Pushing...';

      try {
        const results = await executePushRows(date, ready);
        closeEditor();

        const pushed = results.filter(x => x.status === 'pushed');
        const skipped = results.filter(x => x.status !== 'pushed');
        const lines = results.map(result => {
          if (result.status === 'pushed') {
            return `${result.ticket}: pushed ${formatTime(result.seconds)} | total pushed: ${formatTime(result.totalPushedSeconds)}`;
          }
          if (result.status === 'below-threshold') {
            return `${result.ticket}: below minimum threshold (${result.pushSeconds}s)`;
          }
          return `${result.ticket}: FAILED - ${result.error}`;
        });

        showReportPopup(
          'Jira Daily Log Push',
          `Jira Daily Log Push — ${date}\n\n${lines.join('\n')}` +
          `\n\nNew worklogs created: ${pushed.length}` +
          `\nSkipped/failed: ${skipped.length}`
        );
      } catch (error) {
        closeEditor();
        showReportPopup('Jira Push Failed', `Jira push failed:\n\n${error.message}`);
      }
    });
  }

	  async function executePushRows(
	  date,
	  rows,
	  pushMode = 'advanced'
	) {
		// Final safeguard: validate all manual durations before any Jira request.
		if (pushMode === 'advanced') {
		  const invalidRow = rows.find(row => {
			if (!row.hasManual) return false;

			const hours = Number(row.hours.value) || 0;
			const minutes = Number(row.minutes.value) || 0;

			return (hours * 3600) + (minutes * 60) >
			  MAX_MANUAL_DAILY_SECONDS;
		  });

		  if (invalidRow) {
			throw new Error(
			  `${invalidRow.ticket.ticket}: Maximum allowed manual time per ticket per day is 8 hours.`
			);
		  }
		}
	  if (pushInProgress) {
		throw new Error('A Jira push is already running in this tab.');
	  }

	  if (!acquirePushLock()) {
		throw new Error(
		  'Another Jira tab is currently pushing worklogs. Try again shortly.'
		);
	  }

	  pushInProgress = true;
	  const results = [];

	  try {
		for (const row of rows) {
		  const rowDate = row.date || date;

		  const ticketNumber = String(row.ticket?.ticket || '').trim();

			// Allow only project tickets.
			// Allow only configured project tickets.
			if (!ELIGIBLE_TICKET_REGEX.test(ticketNumber)) {
			  results.push({
				status: 'skipped',
				date: rowDate,
				ticket: ticketNumber,
				reason: `Only ${ELIGIBLE_TICKET_PROJECTS.join(' / ')} tickets are eligible for push`
			  });
			  continue;
			}

		  try {
			const result = await pushOneTicket(
			  rowDate,
			  row.ticket.ticket,
			  row.ticket.trackedSeconds,
			  row.pushSeconds,
			  row.comment.value,
			  pushMode
			);

			results.push(result);
		  } catch (error) {
			results.push({
			  status: 'failed',
			  date: rowDate,
			  ticket: row.ticket.ticket,
			  error: error.message
			});
		  }
		}

		return results;
	  } finally {
		pushInProgress = false;
		releasePushLock();
		renderWidget();
	  }
	}

  // The button opens the editable review popup; no worklog is sent until
  // the user confirms "Push selected worklogs".
  // Automatically push eligible daily worklogs to Jira.
	// This does not open the advanced editor.
	async function pushDailyLog(button) {
	  if (pushInProgress) {
		showReportPopup(
		  'Jira Push',
		  'A Jira push is already running in this tab.'
		);
		return;
	  }

	  if (!getJiraCredentials()) {
		showReportPopup(
		  'Jira Configuration',
		  'Jira credentials are missing.\n\n' +
		  'Please configure JIRA_EMAIL and JIRA_API_TOKEN in the userscript.'
		);
		return;
	  }

	  refreshData();

	  const date = today();
	  const issues = dayData(date);
	  const history = loadPushHistory();

	  const rowsToPush = [];
	  const skipped = [];

	  // // Only include configured project tickets with tracked time.
	  for (const [ticketKey, item] of Object.entries(issues)) {
		if (!ELIGIBLE_TICKET_REGEX.test(ticketKey)) continue;

		const trackedSeconds = Math.floor(Number(item.seconds) || 0);

		if (trackedSeconds <= 0) continue;

		const ticket = ticketKey.toUpperCase();

		const stats = getTicketPushStats(
		  date,
		  ticket,
		  trackedSeconds,
		  history
		);

		const pendingSeconds = stats.automaticPendingSeconds;

		if (pendingSeconds <= 0) {
		  skipped.push(
			`${ticket}: No new time to push (already pushed)`
		  );
		  continue;
		}

		if (pendingSeconds < MIN_TIME_THRESHOLD_SECONDS) {
		  skipped.push(
			`${ticket}: ${formatPendingTime(pendingSeconds)} pending, below minimum threshold`
		  );
		  continue;
		}

		rowsToPush.push({
		  ticket: {
			ticket,
			trackedSeconds: stats.trackedSeconds
		  },
		  pushSeconds: pendingSeconds,
		  comment: {
			value: JIRA_WORKLOG_COMMENT
		  }
		});
	  }

	  if (rowsToPush.length === 0) {
		const report =
		  `Jira Daily Log Push — ${date}\n\n` +
		  'No eligible new worklogs to push.\n\n' +
		  (
			skipped.join('\n') ||
			`No ${ELIGIBLE_TICKET_PROJECT} ticket activity found.`
		  );

		showReportPopup('Jira Daily Log Push', report);
		return;
	  }

	  if (button) {
		button.disabled = true;
		button.textContent = 'Pushing...';
		button.style.opacity = '0.6';
		button.style.cursor = 'wait';
	  }

	  try {
			const results = await executePushRows(
	  date,
	  rowsToPush,
	  'daily'
	);

		const pushed = results.filter(
		  result => result.status === 'pushed'
		);

		const failed = results.filter(
		  result => result.status === 'failed'
		);

		const lines = [];

		for (const result of pushed) {
		  lines.push(
			`${result.ticket}: SUCCESS - pushed ${formatTime(result.seconds)}` +
			` | Total pushed: ${formatTime(result.totalPushedSeconds)} ✅`
		  );
		}

		for (const result of failed) {
		  lines.push(
			`${result.ticket}: FAILED - ${result.error}`
		  );
		}

		lines.push(...skipped);

		const report =
		  `Jira Daily Log Push — ${date}\n\n` +
		  (
			lines.join('\n') ||
			'No worklogs were processed.'
		  ) +
		  `\n\nSuccessful pushes: ${pushed.length}` +
		  `\nFailed pushes: ${failed.length}` +
		  `\nSkipped: ${skipped.length}`;

		showReportPopup('Jira Daily Log Push Result', report);

	  } catch (error) {
		showReportPopup(
		  'Jira Push Failed',
		  `Jira push failed:\n\n${error.message}`
		);
	  }
	}

  // ------------------------------------------------------------------
  // SHARED ACTIVE-TAB LEASE
  // ------------------------------------------------------------------

  function readLease() {
    try {
      return JSON.parse(
        localStorage.getItem(LEASE_KEY) || 'null'
      );
    } catch {
      return null;
    }
  }

  function claimLease(now) {
    if (
      document.visibilityState !== 'visible' ||
      !document.hasFocus()
    ) {
      return false;
    }

    const lease = readLease();

    if (
      !lease ||
      lease.expiresAt < now ||
      lease.tabId === TAB_ID
    ) {
      localStorage.setItem(LEASE_KEY, JSON.stringify({
        tabId: TAB_ID,
        expiresAt: now + LEASE_MS
      }));

      const confirmed = readLease();

      return confirmed && confirmed.tabId === TAB_ID;
    }

    return false;
  }

  // ------------------------------------------------------------------
  // USER ACTIVITY TRACKING
  // ------------------------------------------------------------------

  [
    'mousemove',
    'mousedown',
    'keydown',
    'scroll',
    'touchstart'
  ].forEach(eventName => {
    document.addEventListener(eventName, () => {
      lastActivity = Date.now();
      claimLease(Date.now());
    }, { passive: true });
  });


	// Refresh tracking data when another tab updates it.
  window.addEventListener('storage', event => {
    if (event.key === STORE) {
      refreshData();
      renderWidget();
    }

    if (event.key === WIDGET_STATE_KEY) {
      renderWidget();
    }
  });

  // Resume tracking when the laptop wakes up or Jira tab becomes active.
  function resumeTracker() {
    // Only recover a tab that is currently visible.
    if (document.visibilityState !== 'visible') {
        return;
    }

    const now = Date.now();

    // Reset idle and timer state after waking or returning to the tab.
    lastActivity = now;
    lastTick = now;

    refreshData();

    // Claim the tracking lease only when this tab actually has focus.
    if (document.hasFocus()) {
        claimLease(now);
    }

    renderWidget();
}

  window.addEventListener('focus', resumeTracker);
  window.addEventListener('pageshow', resumeTracker);
  window.addEventListener('online', resumeTracker);

  window.addEventListener('blur', () => {
    lastTick = Date.now();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      resumeTracker();
    } else {
      lastTick = Date.now();
    }

    renderWidget();
  });

  // ------------------------------------------------------------------
  // MAIN TIMER
  // ------------------------------------------------------------------

  setInterval(() => {
    const now = Date.now();

    const gapMs = now - lastTick;

    // Detect a suspended timer after laptop sleep or browser throttling.
    const wasSuspended = gapMs > 15000;

    // Never count the time spent sleeping.
    const elapsed = wasSuspended
        ? 0
        : Math.max(0, Math.min(gapMs / 1000, 10));

    lastTick = now;

    // Recover the idle state when a visible, focused tab resumes.
    if (
        wasSuspended &&
        document.visibilityState === 'visible' &&
        document.hasFocus()
    ) {
        lastActivity = now;
    }

    const date = today();

    if (date !== lastDay) {
      lastDay = date;
      lastActivity = now;
      renderWidget();
    }

    if (
      currentKey &&
      document.visibilityState === 'visible' &&
      document.hasFocus() &&
      now - lastActivity <= IDLE_MS &&
      claimLease(now)
    ) {
      refreshData();

      const issues = dayData(date);

      if (issues[currentKey]) {
        issues[currentKey].seconds =
          (issues[currentKey].seconds || 0) + elapsed;

        save();
      }

      localStorage.setItem(LEASE_KEY, JSON.stringify({
        tabId: TAB_ID,
        expiresAt: now + LEASE_MS
      }));
    }



  }, 5000);

  // ------------------------------------------------------------------
  // DETECT JIRA NAVIGATION / TICKET CHANGES
  // ------------------------------------------------------------------

  setInterval(switchIssue, 1500);

  switchIssue();

 } // End start(CONFIG)

  window.JiraActivityTrackerCore = {
    start: start
  };

})(window);
