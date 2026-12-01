/* ==========================================================================
   Penguin EIS — Executive Information System Logic
   Uses public Supabase anon key + Supabase Auth JWT.
   All executive queries & moderation mutations are enforced server-side via
   PostgreSQL SECURITY DEFINER RPCs requiring app_metadata.role === 'admin'.
   ========================================================================== */

(() => {
  'use strict';

  const SUPABASE_URL = 'https://yeydspjcnjvpxivgodmy.supabase.co';
  const SUPABASE_ANON_KEY =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlleWRzcGpjbmp2cHhpdmdvZG15Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjcwMDUzOTUsImV4cCI6MjA4MjU4MTM5NX0.jCgC7HKOLWRO9QypMqaLVn73QQ5Dd_9bSVk4MOo9MNE';

  const GENDER_COLORS = {
    Female: '#ec4899',
    Male: '#7c3aed',
    Unspecified: '#64748b',
  };

  const TAB_TITLES = {
    overview: 'Executive Overview',
    users: 'Users & Demographics',
    reports: 'Reported Users & Moderation',
    deletions: 'Deleted / Left Accounts',
    safety: 'Blocks & Matching Queue',
  };

  let sb = null;
  let state = {
    tab: 'overview',
    engagementMode: 'messages',
    data: null,
    user: null,
    refreshTimer: null,
    loading: false,
    filters: {
      usersSearch: '',
      usersGender: 'all',
      usersStatus: 'all',
      usersSort: 'newest',
      reportsSearch: '',
      reportsStatus: 'all',
      deletionsSearch: '',
      deletionsGender: 'all',
    },
  };

  const charts = {
    gender: null,
    growth: null,
    age: null,
    engagement: null,
    delGender: null,
  };

  const $ = (id) => document.getElementById(id);

  /* ------------------------------------------------------------------------
     Helpers (safe HTML escaping, formatting, relative timestamps)
     ------------------------------------------------------------------------ */
  function escapeHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeImageUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const trimmed = url.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
  }

  function fmtNumber(n) {
    const num = Number(n ?? 0);
    return Number.isFinite(num) ? num.toLocaleString() : '0';
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function fmtRelative(iso) {
    if (!iso) return 'Never';
    const diffMs = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(diffMs)) return '—';
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days}d ago`;
    return fmtDate(iso);
  }

  function genderColor(label) {
    return GENDER_COLORS[label] || '#a78bfa';
  }

  function genderBadgeHtml(gender) {
    const g = gender || 'Unspecified';
    const cls =
      g === 'Female' ? 'gender-female' : g === 'Male' ? 'gender-male' : 'gender-other';
    return `<span class="gender-badge ${cls}">${escapeHtml(g)}</span>`;
  }

  function reportStatusChip(status) {
    switch (status) {
      case 'open':
        return '<span class="chip chip-amber">Open</span>';
      case 'reviewed':
        return '<span class="chip chip-soft">Reviewed</span>';
      case 'action_taken':
        return '<span class="chip chip-rose">Action Taken</span>';
      case 'dismissed':
        return '<span class="chip">Dismissed</span>';
      default:
        return `<span class="chip">${escapeHtml(status || 'unknown')}</span>`;
    }
  }

  function showToast(message, isError = false) {
    const root = $('toast-root');
    const el = document.createElement('div');
    el.className = `toast ${isError ? 'toast-error' : ''}`;
    el.textContent = message;
    root.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3200);
  }

  function showAuthAlert(msg) {
    const box = $('auth-alert');
    if (!msg) {
      box.classList.add('hidden');
      box.textContent = '';
      return;
    }
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  /* ------------------------------------------------------------------------
     Authentication & Session Lifecycle
     ------------------------------------------------------------------------ */
  function isAdminUser(user) {
    return Boolean(user && user.app_metadata && user.app_metadata.role === 'admin');
  }

  function showAuthScreen() {
    stopAutoRefresh();
    $('app-view').classList.add('hidden');
    $('auth-view').classList.remove('hidden');
  }

  function showAppScreen(user) {
    state.user = user;
    const email = user.email || 'admin@penguin.app';
    $('admin-email').textContent = email;
    $('admin-avatar').textContent = email.slice(0, 1).toUpperCase();
    $('auth-view').classList.add('hidden');
    $('app-view').classList.remove('hidden');
  }

  async function initSession() {
    const { data, error } = await sb.auth.getSession();
    if (error || !data?.session?.user) {
      showAuthScreen();
      return;
    }
    const user = data.session.user;
    if (!isAdminUser(user)) {
      await sb.auth.signOut();
      showAuthAlert('Access denied: this account does not have Penguin EIS admin privileges.');
      showAuthScreen();
      return;
    }
    showAppScreen(user);
    await loadDashboard(false);
    startAutoRefresh();
  }

  async function handleLogin(ev) {
    ev.preventDefault();
    showAuthAlert('');

    const email = $('login-email').value.trim();
    const password = $('login-password').value;
    const btn = $('login-submit');
    const lbl = btn.querySelector('.btn-label');
    const spn = btn.querySelector('.btn-spinner');

    btn.disabled = true;
    lbl.textContent = 'Verifying credentials…';
    spn.classList.remove('hidden');

    try {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;

      const user = data?.user;
      if (!isAdminUser(user)) {
        await sb.auth.signOut();
        showAuthAlert(
          'Signed in, but your account is not authorized as a Penguin EIS admin.'
        );
        return;
      }

      $('login-password').value = '';
      showAppScreen(user);
      await loadDashboard(false);
      startAutoRefresh();
      showToast('Signed in to Penguin EIS');
    } catch (err) {
      showAuthAlert(err?.message || 'Unable to sign in. Please check your credentials.');
    } finally {
      btn.disabled = false;
      lbl.textContent = 'Sign in to EIS Cockpit';
      spn.classList.add('hidden');
    }
  }

  async function handleLogout() {
    stopAutoRefresh();
    await sb.auth.signOut();
    state.data = null;
    state.user = null;
    showAuthScreen();
    showToast('Signed out');
  }

  /* ------------------------------------------------------------------------
     Data Loading via Admin-Gated RPC `eis_get_overview()`
     ------------------------------------------------------------------------ */
  async function loadDashboard(silent = false) {
    if (state.loading) return;
    state.loading = true;
    const icon = $('refresh-icon');
    if (icon) icon.classList.add('spinning');

    try {
      const { data, error } = await sb.rpc('eis_get_overview');
      if (error) throw error;
      state.data = data;
      renderAll();

      const syncedAt = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      $('sync-status').textContent = `Synced live · ${syncedAt}`;
      if (!silent) {
        // Silent on initial load; toast on manual button click handled by caller
      }
    } catch (err) {
      console.error('EIS load error:', err);
      $('sync-status').textContent = 'Sync failed — check admin session';
      if (!silent) {
        showToast(err?.message || 'Failed to load EIS telemetry', true);
      }
      if (String(err?.code) === '42501') {
        await handleLogout();
        showAuthAlert('Session no longer has admin access.');
      }
    } finally {
      state.loading = false;
      if (icon) icon.classList.remove('spinning');
    }
  }

  function startAutoRefresh() {
    stopAutoRefresh();
    if (!$('auto-refresh-toggle').checked) return;
    state.refreshTimer = setInterval(() => {
      if (!document.hidden && state.user) {
        loadDashboard(true);
      }
    }, 30000);
  }

  function stopAutoRefresh() {
    if (state.refreshTimer) {
      clearInterval(state.refreshTimer);
      state.refreshTimer = null;
    }
  }

  /* ------------------------------------------------------------------------
     Rendering Orchestrator
     ------------------------------------------------------------------------ */
  function renderAll() {
    if (!state.data) return;
    const d = state.data;

    // Sidebar badges
    $('nav-badge-users').textContent = fmtNumber(d.kpis.total_users);
    $('nav-badge-deletions').textContent = fmtNumber(d.kpis.deleted_total);
    $('nav-badge-blocks').textContent = fmtNumber(d.kpis.total_blocks);

    const openRep = Number(d.kpis.open_reports || 0);
    const repBadge = $('nav-badge-reports');
    repBadge.textContent = fmtNumber(openRep);
    repBadge.classList.toggle('hidden', openRep === 0);

    renderOverview(d);
    renderUsersTable();
    renderReportsSection();
    renderDeletionsSection();
    renderSafetySection(d);
  }

  /* ------------------------------------------------------------------------
     TAB 1: EXECUTIVE OVERVIEW
     ------------------------------------------------------------------------ */
  function renderOverview(d) {
    const k = d.kpis;
    const totalUsers = Number(k.total_users || 0);
    const onlineNow = Number(k.online_now || 0);
    const onlinePct = totalUsers > 0 ? Math.round((onlineNow / totalUsers) * 100) : 0;

    $('kpi-total-users').textContent = fmtNumber(totalUsers);
    $('kpi-new-7d').textContent = `+${fmtNumber(k.new_7d)} last 7d`;
    $('kpi-new-30d').textContent = `+${fmtNumber(k.new_30d)} in 30d`;

    $('kpi-online-now').textContent = fmtNumber(onlineNow);
    $('kpi-online-pct').textContent = `${onlinePct}% online`;
    $('kpi-active-queue').textContent = `${fmtNumber(k.active_queue)} in match queue`;

    // Gender KPI card
    const genders = d.gender_breakdown || [];
    if (genders.length > 0) {
      $('kpi-gender-summary').textContent = genders
        .slice(0, 2)
        .map((g) => `${g.gender} ${g.pct}%`)
        .join(' · ');
      $('kpi-gender-bar').innerHTML = genders
        .map(
          (g) =>
            `<div class="gender-mini-seg" style="width:${Math.max(4, Number(g.pct || 0))}%;background:${genderColor(g.gender)}" title="${escapeHtml(g.gender)}: ${g.count} (${g.pct}%)"></div>`
        )
        .join('');
      $('kpi-gender-legend').textContent = genders
        .map((g) => `${g.gender}: ${g.count}`)
        .join(' · ');
    } else {
      $('kpi-gender-summary').textContent = 'No users yet';
      $('kpi-gender-bar').innerHTML = '';
      $('kpi-gender-legend').textContent = '—';
    }

    // Reports KPI
    const openRep = Number(k.open_reports || 0);
    $('kpi-open-reports').textContent = fmtNumber(openRep);
    const repStatus = $('kpi-reports-status');
    repStatus.textContent = openRep > 0 ? 'Needs review' : 'Queue clear';
    repStatus.className = `chip ${openRep > 0 ? 'chip-amber' : 'chip-emerald'}`;
    $('kpi-total-reports').textContent = `${fmtNumber(k.total_reports)} total reports`;

    // Deletions KPI
    $('kpi-deleted-total').textContent = fmtNumber(k.deleted_total);
    $('kpi-retention-pct').textContent = `${Number(k.retention_pct ?? 100).toFixed(1)}% retained`;
    $('kpi-deleted-30d').textContent = `${fmtNumber(k.deleted_30d)} left in 30d`;

    // Chats & Reveal KPI
    $('kpi-total-chats').textContent = fmtNumber(k.total_chats);
    $('kpi-reveal-rate').textContent = `${Number(k.reveal_rate_pct ?? 0).toFixed(1)}% revealed`;
    $('kpi-messages-summary').textContent = `${fmtNumber(k.total_messages)} msgs · ${Number(k.total_voice_minutes ?? 0).toFixed(1)}m voice`;

    // Charts
    renderGenderChart(genders, totalUsers);
    renderGrowthChart(d.daily_series || []);
    renderAgeChart(d.age_brackets || []);
    renderEngagementChart();

    // Bottom split intelligence lists
    renderOverviewReports(d.reports || []);
    renderOverviewDeletions(d.deletions || []);
  }

  function baseChartScales() {
    return {
      x: {
        grid: { color: 'rgba(255,255,255,0.04)', drawBorder: false },
        ticks: { color: '#8b86a8', font: { size: 11 } },
      },
      y: {
        beginAtZero: true,
        grid: { color: 'rgba(255,255,255,0.05)', drawBorder: false },
        ticks: { color: '#8b86a8', precision: 0, font: { size: 11 } },
      },
    };
  }

  function darkTooltip() {
    return {
      backgroundColor: '#16162a',
      titleColor: '#f8f7ff',
      bodyColor: '#d4d0e8',
      borderColor: 'rgba(167,139,250,0.32)',
      borderWidth: 1,
      padding: 10,
      cornerRadius: 10,
    };
  }

  function renderGenderChart(genders, totalUsers) {
    $('gender-total-badge').textContent = `${fmtNumber(totalUsers)} users`;
    $('donut-center-num').textContent = fmtNumber(totalUsers);

    const listEl = $('gender-breakdown-list');
    if (genders.length === 0) {
      listEl.innerHTML = '<div class="muted">No demographic data yet.</div>';
    } else {
      listEl.innerHTML = genders
        .map(
          (g) => `
          <div class="breakdown-row">
            <div class="breakdown-left">
              <span class="dot-color" style="background:${genderColor(g.gender)}"></span>
              <div>
                <div class="breakdown-name">${escapeHtml(g.gender)}</div>
                <div class="breakdown-sub">${fmtNumber(g.online_count)} online now</div>
              </div>
            </div>
            <div class="breakdown-right">
              <div class="breakdown-val">${fmtNumber(g.count)}</div>
              <div class="breakdown-pct">${Number(g.pct || 0).toFixed(1)}%</div>
            </div>
          </div>`
        )
        .join('');
    }

    const ctx = $('chart-gender').getContext('2d');
    if (charts.gender) charts.gender.destroy();
    charts.gender = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: genders.map((g) => g.gender),
        datasets: [
          {
            data: genders.map((g) => g.count),
            backgroundColor: genders.map((g) => genderColor(g.gender)),
            borderColor: '#121220',
            borderWidth: 3,
            hoverOffset: 5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '72%',
        plugins: {
          legend: { display: false },
          tooltip: darkTooltip(),
        },
      },
    });
  }

  function renderGrowthChart(series) {
    const labels = series.map((s) => s.day.slice(5)); // MM-DD
    const signups = series.map((s) => Number(s.signups || 0));
    const deletions = series.map((s) => Number(s.deletions || 0));

    const ctx = $('chart-growth').getContext('2d');
    const gradPurple = ctx.createLinearGradient(0, 0, 0, 240);
    gradPurple.addColorStop(0, 'rgba(124, 58, 237, 0.32)');
    gradPurple.addColorStop(1, 'rgba(124, 58, 237, 0.0)');

    if (charts.growth) charts.growth.destroy();
    charts.growth = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'New Signups',
            data: signups,
            borderColor: '#8b5cf6',
            backgroundColor: gradPurple,
            fill: true,
            tension: 0.35,
            borderWidth: 2.2,
            pointRadius: 2,
            pointHoverRadius: 5,
          },
          {
            label: 'Deleted / Left',
            data: deletions,
            borderColor: '#f43f5e',
            backgroundColor: 'rgba(244, 63, 94, 0.12)',
            fill: false,
            tension: 0.35,
            borderWidth: 2,
            borderDash: [4, 4],
            pointRadius: 2,
            pointHoverRadius: 5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: darkTooltip(),
        },
        scales: baseChartScales(),
      },
    });
  }

  function renderAgeChart(brackets) {
    const ctx = $('chart-age').getContext('2d');
    if (charts.age) charts.age.destroy();
    charts.age = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: brackets.map((b) => b.bracket),
        datasets: [
          {
            label: 'Users',
            data: brackets.map((b) => Number(b.count || 0)),
            backgroundColor: 'rgba(124, 58, 237, 0.78)',
            hoverBackgroundColor: '#a78bfa',
            borderRadius: 8,
            maxBarThickness: 38,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: darkTooltip(),
        },
        scales: baseChartScales(),
      },
    });
  }

  function renderEngagementChart() {
    if (!state.data) return;
    const d = state.data;
    const mode = state.engagementMode;
    let labels = [];
    let values = [];
    let barColors = 'rgba(167, 139, 250, 0.8)';

    if (mode === 'messages') {
      $('engagement-chart-title').textContent = '14-Day Messaging Volume';
      $('engagement-chart-sub').textContent = 'Daily messages sent across anonymous & friend chats';
      const last14 = (d.daily_series || []).slice(-14);
      labels = last14.map((x) => x.day.slice(5));
      values = last14.map((x) => Number(x.messages || 0));
      barColors = 'rgba(124, 58, 237, 0.82)';
    } else if (mode === 'modes') {
      $('engagement-chart-title').textContent = 'Chat Modes & Mutual Reveal Funnel';
      $('engagement-chart-sub').textContent = 'Conversion from anonymous encounters to mutual friends';
      const rows = d.chat_modes || [];
      labels = rows.map((x) => x.category);
      values = rows.map((x) => Number(x.count || 0));
      barColors = ['#7c3aed', '#10b981', '#a78bfa', '#ec4899'];
    } else {
      $('engagement-chart-title').textContent = 'Message Media Breakdown';
      $('engagement-chart-sub').textContent = 'Volume of text, image, audio, call, and system events';
      const rows = d.message_types || [];
      labels = rows.map((x) => x.type);
      values = rows.map((x) => Number(x.count || 0));
      barColors = ['#8b5cf6', '#ec4899', '#10b981', '#f59e0b', '#64748b'];
    }

    const ctx = $('chart-engagement').getContext('2d');
    if (charts.engagement) charts.engagement.destroy();
    charts.engagement = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Count',
            data: values,
            backgroundColor: barColors,
            borderRadius: 8,
            maxBarThickness: 40,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: darkTooltip(),
        },
        scales: baseChartScales(),
      },
    });
  }

  function renderOverviewReports(reports) {
    const el = $('overview-reports-list');
    const open = reports.filter((r) => r.status === 'open').slice(0, 4);
    const items = open.length > 0 ? open : reports.slice(0, 4);

    if (items.length === 0) {
      el.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-title">No reported users</div>
          <div>Your moderation queue is completely clear. Reports filed in Penguin appear here automatically.</div>
        </div>`;
      return;
    }

    el.innerHTML = items
      .map(
        (r) => `
        <div class="compact-item">
          <div>
            <div class="user-name">${escapeHtml(r.reported_name)} <span class="muted">· ${escapeHtml(r.reason)}</span></div>
            <div class="user-email">Reported by ${escapeHtml(r.reporter_name)} · ${fmtRelative(r.created_at)}</div>
          </div>
          ${reportStatusChip(r.status)}
        </div>`
      )
      .join('');
  }

  function renderOverviewDeletions(deletions) {
    const el = $('overview-deletions-list');
    const recent = deletions.slice(0, 4);
    if (recent.length === 0) {
      el.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-title">Zero accounts deleted so far</div>
          <div>100% retention. Any user who deletes their Penguin account will be logged here automatically.</div>
        </div>`;
      return;
    }

    el.innerHTML = recent
      .map(
        (d) => `
        <div class="compact-item">
          <div>
            <div class="user-name">${escapeHtml(d.display_name)} <span class="muted">(${escapeHtml(d.gender)})</span></div>
            <div class="user-email">Active ${fmtNumber(d.days_active)}d · ${fmtNumber(d.chats_count)} chats · Left ${fmtRelative(d.deleted_at)}</div>
          </div>
          <span class="chip chip-rose">Left</span>
        </div>`
      )
      .join('');
  }

  /* ------------------------------------------------------------------------
     TAB 2: USERS DIRECTORY
     ------------------------------------------------------------------------ */
  function getFilteredUsers() {
    const all = state.data?.users || [];
    const q = state.filters.usersSearch.toLowerCase();
    const g = state.filters.usersGender;
    const st = state.filters.usersStatus;
    const sort = state.filters.usersSort;

    let rows = all.filter((u) => {
      if (g !== 'all' && u.gender !== g) return false;
      if (st === 'online' && !u.is_online) return false;
      if (st === 'reported' && Number(u.reports_received || 0) === 0) return false;
      if (q) {
        const hay = `${u.display_name || ''} ${u.email || ''} ${u.id || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    rows = [...rows].sort((a, b) => {
      switch (sort) {
        case 'last_seen':
          return new Date(b.last_seen || 0) - new Date(a.last_seen || 0);
        case 'chats':
          return Number(b.chats_count || 0) - Number(a.chats_count || 0);
        case 'reports':
          return Number(b.reports_received || 0) - Number(a.reports_received || 0);
        case 'voice':
          return Number(b.call_seconds_used || 0) - Number(a.call_seconds_used || 0);
        default:
          return new Date(b.created_at || 0) - new Date(a.created_at || 0);
      }
    });
    return rows;
  }

  function renderUsersTable() {
    const rows = getFilteredUsers();
    const total = (state.data?.users || []).length;
    $('users-count-label').textContent = `Showing ${fmtNumber(rows.length)} of ${fmtNumber(total)} active users`;

    const tbody = $('users-tbody');
    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9"><div class="empty-state"><div class="empty-state-title">No matching users</div><div>Try clearing your search or gender filter.</div></div></td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((u) => {
        const img = safeImageUrl(u.image_url);
        const initial = escapeHtml((u.display_name || 'P').slice(0, 1).toUpperCase());
        const avatarHtml = img
          ? `<img src="${escapeHtml(img)}" alt="" class="avatar" loading="lazy" />`
          : `<div class="avatar">${initial}</div>`;
        const voiceMins = (Number(u.call_seconds_used || 0) / 60).toFixed(1);
        const repCnt = Number(u.reports_received || 0);

        return `
          <tr class="clickable-row" data-user-id="${escapeHtml(u.id)}">
            <td>
              <div class="user-cell">
                ${avatarHtml}
                <div>
                  <div class="user-name">${escapeHtml(u.display_name)}</div>
                  <div class="user-email">${escapeHtml(u.email || 'No email')}</div>
                </div>
              </div>
            </td>
            <td>${genderBadgeHtml(u.gender)}</td>
            <td class="mono">${u.age !== null && u.age !== undefined ? escapeHtml(u.age) : '—'}</td>
            <td>
              <span class="presence-badge">
                <span class="presence-dot ${u.is_online ? 'online' : ''}"></span>
                <span>${u.is_online ? 'Online' : fmtRelative(u.last_seen)}</span>
              </span>
            </td>
            <td class="num">${fmtNumber(u.chats_count)}</td>
            <td class="num">${fmtNumber(u.friends_count)}</td>
            <td class="num">${voiceMins}m</td>
            <td class="num">${
              repCnt > 0
                ? `<span class="chip chip-rose">${fmtNumber(repCnt)}</span>`
                : '<span class="muted">0</span>'
            }</td>
            <td class="muted">${fmtDate(u.created_at)}</td>
          </tr>`;
      })
      .join('');
  }

  function openUserDrawer(userId) {
    const u = (state.data?.users || []).find((x) => x.id === userId);
    if (!u) return;

    const userReports = (state.data?.reports || []).filter(
      (r) => r.reported_user_id === userId || r.reporter_id === userId
    );
    const img = safeImageUrl(u.image_url);
    const initial = escapeHtml((u.display_name || 'P').slice(0, 1).toUpperCase());
    const avatarHtml = img
      ? `<img src="${escapeHtml(img)}" alt="" class="avatar drawer-avatar" />`
      : `<div class="avatar drawer-avatar">${initial}</div>`;

    $('drawer-body').innerHTML = `
      <div class="drawer-hero">
        ${avatarHtml}
        <div>
          <h4 style="font-size:17px">${escapeHtml(u.display_name)}</h4>
          <div class="muted">${escapeHtml(u.email || 'No email')}</div>
          <div style="margin-top:6px;display:flex;gap:8px;align-items:center">
            ${genderBadgeHtml(u.gender)}
            <span class="chip ${u.is_online ? 'chip-emerald' : ''}">${u.is_online ? 'Online Now' : 'Offline'}</span>
          </div>
        </div>
      </div>

      <div class="drawer-grid">
        <div class="drawer-stat">
          <div class="drawer-stat-lbl">Age</div>
          <div class="drawer-stat-val mono">${u.age ?? '—'}</div>
        </div>
        <div class="drawer-stat">
          <div class="drawer-stat-lbl">Joined</div>
          <div class="drawer-stat-val" style="font-size:13.5px">${fmtDate(u.created_at)}</div>
        </div>
        <div class="drawer-stat">
          <div class="drawer-stat-lbl">Chats</div>
          <div class="drawer-stat-val mono">${fmtNumber(u.chats_count)}</div>
        </div>
        <div class="drawer-stat">
          <div class="drawer-stat-lbl">Revealed Friends</div>
          <div class="drawer-stat-val mono">${fmtNumber(u.friends_count)}</div>
        </div>
        <div class="drawer-stat">
          <div class="drawer-stat-lbl">Reports Received</div>
          <div class="drawer-stat-val mono">${fmtNumber(u.reports_received)}</div>
        </div>
        <div class="drawer-stat">
          <div class="drawer-stat-lbl">Blocks Received</div>
          <div class="drawer-stat-val mono">${fmtNumber(u.blocks_received)}</div>
        </div>
        <div class="drawer-stat">
          <div class="drawer-stat-lbl">Voice Used</div>
          <div class="drawer-stat-val mono">${(Number(u.call_seconds_used || 0) / 60).toFixed(1)} min</div>
        </div>
        <div class="drawer-stat">
          <div class="drawer-stat-lbl">Last Seen</div>
          <div class="drawer-stat-val" style="font-size:13px">${fmtRelative(u.last_seen)}</div>
        </div>
      </div>

      <div class="drawer-stat">
        <div class="drawer-stat-lbl">User UUID</div>
        <div class="mono" style="font-size:11.5px;word-break:break-all;margin-top:4px;color:var(--text-secondary)">${escapeHtml(u.id)}</div>
      </div>

      <div>
        <div class="drawer-stat-lbl" style="margin-bottom:8px">Moderation History (${userReports.length})</div>
        ${
          userReports.length === 0
            ? '<div class="muted">No reports filed by or against this user.</div>'
            : `<div class="compact-list">${userReports
                .map(
                  (r) => `
                  <div class="compact-item">
                    <div>
                      <div style="font-size:12.5px;font-weight:600">${
                        r.reported_user_id === userId ? 'Reported for:' : 'Filed report:'
                      } ${escapeHtml(r.reason)}</div>
                      <div class="muted">${fmtDateTime(r.created_at)}</div>
                    </div>
                    ${reportStatusChip(r.status)}
                  </div>`
                )
                .join('')}</div>`
        }
      </div>
    `;

    $('drawer-backdrop').classList.remove('hidden');
    $('user-drawer').classList.remove('hidden');
    $('user-drawer').setAttribute('aria-hidden', 'false');
  }

  function closeUserDrawer() {
    $('drawer-backdrop').classList.add('hidden');
    $('user-drawer').classList.add('hidden');
    $('user-drawer').setAttribute('aria-hidden', 'true');
  }

  /* ------------------------------------------------------------------------
     TAB 3: REPORTED USERS & MODERATION
     ------------------------------------------------------------------------ */
  function getFilteredReports() {
    const all = state.data?.reports || [];
    const q = state.filters.reportsSearch.toLowerCase();
    const st = state.filters.reportsStatus;

    return all.filter((r) => {
      if (st !== 'all' && r.status !== st) return false;
      if (q) {
        const hay = `${r.reported_name} ${r.reported_email} ${r.reporter_name} ${r.reason} ${r.admin_notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderReportsSection() {
    const k = state.data?.kpis || {};
    $('rep-kpi-open').textContent = fmtNumber(k.open_reports);
    $('rep-kpi-total').textContent = fmtNumber(k.total_reports);
    $('rep-kpi-unique').textContent = fmtNumber(k.unique_reported_users);
    $('rep-kpi-blocks').textContent = fmtNumber(k.total_blocks);

    const rows = getFilteredReports();
    const container = $('reports-container');

    if (rows.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-title">No reports match this view</div>
          <div>When any Penguin member reports another user in-app, it lands right here with one-click moderation actions.</div>
        </div>`;
      return;
    }

    container.innerHTML = rows
      .map(
        (r) => `
        <article class="report-card ${r.status === 'open' ? 'report-open' : ''}" data-report-id="${escapeHtml(r.id)}">
          <div class="report-head">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="user-name" style="font-size:15px">${escapeHtml(r.reported_name)}</span>
                ${genderBadgeHtml(r.reported_gender)}
                <span class="chip ${r.reported_is_active ? 'chip-emerald' : 'chip-rose'}">${r.reported_is_active ? 'Active Account' : 'Deleted Account'}</span>
                <span class="chip chip-rose">${fmtNumber(r.reported_total_reports)} total reports</span>
              </div>
              <div class="muted" style="margin-top:4px">
                ${escapeHtml(r.reported_email || 'No email')} · Reported by <strong>${escapeHtml(r.reporter_name)}</strong> on ${fmtDateTime(r.created_at)}
              </div>
            </div>
            <div>${reportStatusChip(r.status)}</div>
          </div>

          <div class="report-reason">
            <strong>Reason:</strong> ${escapeHtml(r.reason)}
          </div>

          <div class="report-actions">
            <input
              type="text"
              class="notes-input"
              placeholder="Add admin moderation note…"
              value="${escapeHtml(r.admin_notes || '')}"
              data-notes-for="${escapeHtml(r.id)}"
            />
            <div class="action-btns">
              <button type="button" class="btn btn-xs btn-emerald" data-mod-status="reviewed" data-mod-id="${escapeHtml(r.id)}">Mark Reviewed</button>
              <button type="button" class="btn btn-xs btn-rose" data-mod-status="action_taken" data-mod-id="${escapeHtml(r.id)}">Action Taken</button>
              <button type="button" class="btn btn-xs btn-ghost" data-mod-status="dismissed" data-mod-id="${escapeHtml(r.id)}">Dismiss</button>
              ${
                r.status !== 'open'
                  ? `<button type="button" class="btn btn-xs btn-amber" data-mod-status="open" data-mod-id="${escapeHtml(r.id)}">Reopen</button>`
                  : ''
              }
            </div>
          </div>
        </article>`
      )
      .join('');
  }

  async function updateReportStatus(reportId, status) {
    const noteEl = document.querySelector(`[data-notes-for="${CSS.escape(reportId)}"]`);
    const notes = noteEl ? noteEl.value.trim() : null;

    try {
      const { error } = await sb.rpc('eis_update_report_status', {
        p_report_id: reportId,
        p_status: status,
        p_notes: notes || null,
      });
      if (error) throw error;
      showToast(`Report marked as ${status.replace('_', ' ')}`);
      await loadDashboard(true);
    } catch (err) {
      showToast(err?.message || 'Failed to update report status', true);
    }
  }

  /* ------------------------------------------------------------------------
     TAB 4: DELETED / LEFT ACCOUNTS (CHURN)
     ------------------------------------------------------------------------ */
  function getFilteredDeletions() {
    const all = state.data?.deletions || [];
    const q = state.filters.deletionsSearch.toLowerCase();
    const g = state.filters.deletionsGender;

    return all.filter((d) => {
      if (g !== 'all' && d.gender !== g) return false;
      if (q) {
        const hay = `${d.display_name || ''} ${d.email || ''} ${d.reason || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderDeletionsSection() {
    const k = state.data?.kpis || {};
    $('del-kpi-total').textContent = fmtNumber(k.deleted_total);
    $('del-kpi-30d').textContent = fmtNumber(k.deleted_30d);
    $('del-kpi-retention').textContent = `${Number(k.retention_pct ?? 100).toFixed(1)}%`;
    $('del-kpi-tenure').textContent = `${Number(k.avg_days_before_leaving ?? 0).toFixed(1)}d`;

    // Deleted accounts by gender bar chart
    const delGender = state.data?.deletion_gender_breakdown || [];
    const ctx = $('chart-del-gender').getContext('2d');
    if (charts.delGender) charts.delGender.destroy();

    const labels = delGender.length > 0 ? delGender.map((x) => x.gender) : ['Female', 'Male', 'Unspecified'];
    const values = delGender.length > 0 ? delGender.map((x) => Number(x.count || 0)) : [0, 0, 0];

    charts.delGender = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Deleted Accounts',
            data: values,
            backgroundColor: labels.map((l) => genderColor(l)),
            borderRadius: 8,
            maxBarThickness: 44,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: darkTooltip() },
        scales: baseChartScales(),
      },
    });

    const rows = getFilteredDeletions();
    const tbody = $('deletions-tbody');
    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9"><div class="empty-state"><div class="empty-state-title">No deleted or left accounts recorded</div><div>Your automatic deletion trigger is active. Every future account deletion will appear here with gender, age, tenure, chats, and reports.</div></div></td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map(
        (d) => `
        <tr>
          <td>
            <div class="user-name">${escapeHtml(d.display_name)}</div>
            <div class="user-email">${escapeHtml(d.email || '—')}</div>
          </td>
          <td>${genderBadgeHtml(d.gender)}</td>
          <td class="mono">${d.age_at_deletion ?? '—'}</td>
          <td class="num">${fmtNumber(d.days_active)}d</td>
          <td class="num">${fmtNumber(d.chats_count)}</td>
          <td class="num">${
            Number(d.reports_received || 0) > 0
              ? `<span class="chip chip-rose">${fmtNumber(d.reports_received)}</span>`
              : '<span class="muted">0</span>'
          }</td>
          <td><span class="chip">${escapeHtml(d.reason)}</span></td>
          <td class="muted">${fmtDate(d.joined_at)}</td>
          <td class="muted">${fmtDateTime(d.deleted_at)}</td>
        </tr>`
      )
      .join('');
  }

  /* ------------------------------------------------------------------------
     TAB 5: BLOCKS & SAFETY
     ------------------------------------------------------------------------ */
  function renderSafetySection(d) {
    const k = d.kpis || {};
    $('safety-kpi-queue').textContent = fmtNumber(k.active_queue);
    $('safety-kpi-blocks').textContent = fmtNumber(k.total_blocks);
    $('safety-kpi-calls').textContent = fmtNumber(k.total_calls);
    $('safety-kpi-voice-mins').textContent = `${Number(k.total_voice_minutes ?? 0).toFixed(1)} total call minutes`;

    const blocks = d.blocks || [];
    const tbody = $('blocks-tbody');
    if (blocks.length === 0) {
      tbody.innerHTML = `<tr><td colspan="3"><div class="empty-state"><div class="empty-state-title">No user blocks recorded</div><div>Blocked pairs between Penguin members will be tracked here.</div></div></td></tr>`;
      return;
    }

    tbody.innerHTML = blocks
      .map(
        (b) => `
        <tr>
          <td>
            <div class="user-name">${escapeHtml(b.blocker_name)}</div>
            <div class="user-email">${escapeHtml(b.blocker_email)}</div>
          </td>
          <td>
            <div class="user-name">${escapeHtml(b.blocked_name)}</div>
            <div class="user-email">${escapeHtml(b.blocked_email)}</div>
          </td>
          <td class="muted">${fmtDateTime(b.created_at)}</td>
        </tr>`
      )
      .join('');
  }

  /* ------------------------------------------------------------------------
     CSV EXPORT
     ------------------------------------------------------------------------ */
  function csvCell(v) {
    const s = v === null || v === undefined ? '' : String(v);
    return `"${s.replace(/"/g, '""')}"`;
  }

  function exportCurrentCsv() {
    if (!state.data) return;
    let filename = 'penguin-eis.csv';
    let headers = [];
    let rows = [];

    if (state.tab === 'users') {
      filename = 'penguin-users.csv';
      headers = ['ID', 'Display Name', 'Email', 'Gender', 'Age', 'Online', 'Chats', 'Friends', 'Voice Mins', 'Reports', 'Joined'];
      rows = getFilteredUsers().map((u) => [
        u.id, u.display_name, u.email, u.gender, u.age ?? '', u.is_online,
        u.chats_count, u.friends_count, (Number(u.call_seconds_used || 0) / 60).toFixed(1),
        u.reports_received, u.created_at,
      ]);
    } else if (state.tab === 'reports') {
      filename = 'penguin-reports.csv';
      headers = ['Report ID', 'Status', 'Reported User', 'Reported Email', 'Gender', 'Account Active', 'Reason', 'Reporter', 'Admin Notes', 'Created At'];
      rows = getFilteredReports().map((r) => [
        r.id, r.status, r.reported_name, r.reported_email, r.reported_gender,
        r.reported_is_active, r.reason, r.reporter_name, r.admin_notes || '', r.created_at,
      ]);
    } else if (state.tab === 'deletions') {
      filename = 'penguin-deleted-accounts.csv';
      headers = ['Deleted User ID', 'Display Name', 'Email', 'Gender', 'Age', 'Days Active', 'Chats', 'Reports', 'Reason', 'Joined At', 'Deleted At'];
      rows = getFilteredDeletions().map((d) => [
        d.deleted_user_id, d.display_name, d.email, d.gender, d.age_at_deletion ?? '',
        d.days_active, d.chats_count, d.reports_received, d.reason, d.joined_at, d.deleted_at,
      ]);
    } else if (state.tab === 'safety') {
      filename = 'penguin-blocks.csv';
      headers = ['Block ID', 'Blocker', 'Blocker Email', 'Blocked User', 'Blocked Email', 'Blocked At'];
      rows = (state.data.blocks || []).map((b) => [
        b.id, b.blocker_name, b.blocker_email, b.blocked_name, b.blocked_email, b.created_at,
      ]);
    } else {
      filename = 'penguin-eis-kpis.csv';
      headers = ['Metric', 'Value'];
      rows = Object.entries(state.data.kpis || {}).map(([k, v]) => [k, v]);
    }

    const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported ${filename}`);
  }

  /* ------------------------------------------------------------------------
     Navigation & UI Event Wiring
     ------------------------------------------------------------------------ */
  function switchTab(tabName) {
    if (!TAB_TITLES[tabName]) return;
    state.tab = tabName;
    $('view-title').textContent = TAB_TITLES[tabName];

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });
    closeMobileSidebar();

    // Ensure Chart.js resizes crisply when switching into hidden tab
    if (tabName === 'deletions' && charts.delGender) {
      setTimeout(() => charts.delGender.resize(), 40);
    }
  }

  function openMobileSidebar() {
    $('sidebar').classList.add('open');
    $('sidebar-backdrop').classList.remove('hidden');
  }

  function closeMobileSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebar-backdrop').classList.add('hidden');
  }

  function bindEvents() {
    $('login-form').addEventListener('submit', handleLogin);
    $('toggle-password').addEventListener('click', () => {
      const inp = $('login-password');
      const reveal = inp.type === 'password';
      inp.type = reveal ? 'text' : 'password';
      $('toggle-password').setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
    });

    $('btn-logout').addEventListener('click', handleLogout);
    $('btn-refresh').addEventListener('click', async () => {
      await loadDashboard(false);
      showToast('EIS data refreshed');
    });
    $('btn-export').addEventListener('click', exportCurrentCsv);

    $('auto-refresh-toggle').addEventListener('change', (e) => {
      if (e.target.checked) startAutoRefresh();
      else stopAutoRefresh();
    });

    // Sidebar navigation
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Quick jump cards/buttons
    document.querySelectorAll('[data-jump]').forEach((el) => {
      el.addEventListener('click', () => switchTab(el.dataset.jump));
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          switchTab(el.dataset.jump);
        }
      });
    });

    // Mobile sidebar drawer
    $('open-sidebar').addEventListener('click', openMobileSidebar);
    $('close-sidebar').addEventListener('click', closeMobileSidebar);
    $('sidebar-backdrop').addEventListener('click', closeMobileSidebar);

    // Engagement chart segmented toggle
    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.engagementMode = btn.dataset.eng;
        renderEngagementChart();
      });
    });

    // Users filters
    $('users-search').addEventListener('input', (e) => {
      state.filters.usersSearch = e.target.value;
      renderUsersTable();
    });
    $('users-gender-filter').addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      $('users-gender-filter').querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.filters.usersGender = btn.dataset.val;
      renderUsersTable();
    });
    $('users-status-filter').addEventListener('change', (e) => {
      state.filters.usersStatus = e.target.value;
      renderUsersTable();
    });
    $('users-sort').addEventListener('change', (e) => {
      state.filters.usersSort = e.target.value;
      renderUsersTable();
    });
    $('users-tbody').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-user-id]');
      if (tr) openUserDrawer(tr.dataset.userId);
    });

    // Reports filters & moderation actions
    $('reports-search').addEventListener('input', (e) => {
      state.filters.reportsSearch = e.target.value;
      renderReportsSection();
    });
    $('reports-status-filter').addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      $('reports-status-filter').querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.filters.reportsStatus = btn.dataset.val;
      renderReportsSection();
    });
    $('reports-container').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mod-status]');
      if (!btn) return;
      btn.disabled = true;
      updateReportStatus(btn.dataset.modId, btn.dataset.modStatus).finally(() => {
        btn.disabled = false;
      });
    });

    // Deletions filters
    $('deletions-search').addEventListener('input', (e) => {
      state.filters.deletionsSearch = e.target.value;
      renderDeletionsSection();
    });
    $('deletions-gender-filter').addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      $('deletions-gender-filter').querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.filters.deletionsGender = btn.dataset.val;
      renderDeletionsSection();
    });

    // User drawer close
    $('close-drawer').addEventListener('click', closeUserDrawer);
    $('drawer-backdrop').addEventListener('click', closeUserDrawer);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeUserDrawer();
    });
  }

  /* ------------------------------------------------------------------------
     Bootstrap
     ------------------------------------------------------------------------ */
  document.addEventListener('DOMContentLoaded', () => {
    if (!window.supabase || !window.supabase.createClient) {
      showAuthAlert('Supabase client failed to load. Please check your internet connection.');
      return;
    }
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true },
    });

    bindEvents();
    initSession();
  });
})();
