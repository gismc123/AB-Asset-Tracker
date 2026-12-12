/**
 * The one script the proxy injects into Actual's page.
 *
 * It adds an "Email report" item and a "Loans" item to Actual's sidebar,
 * with each loan listed under Loans, and when either is clicked shows its
 * screens in the content area next to the sidebar. Everything here is defensive: if Actual's markup changes and
 * the sidebar can't be found, the script does nothing and Actual keeps
 * working exactly as before.
 */
import { createClient } from '../ui/api.js';
import type { TrackerPage } from '../ui/components/TrackerApp.js';
import { EMAIL_ICON_SVG, TRACKER_ICON_SVG } from '../ui/loanTypes.js';
import { mountTrackerApp, type MountedApp } from '../ui/mount.js';
import { mountSidebarLoans, type MountedSidebar } from '../ui/sidebar.js';

const LOG = '[asset-tracker]';
const ITEM_ATTR = 'data-asset-tracker';
const LIST_ATTR = 'data-asset-tracker-list';

// The URL carries #loans or #email-report while that screen is open, as its
// own history entry, so Back closes it and reload or a bookmark reopens it.
const PAGES: Record<TrackerPage, { label: string; hash: string; icon: string }> = {
  report: { label: 'Email report', hash: '#email-report', icon: EMAIL_ICON_SVG },
  loans: { label: 'Loans', hash: '#loans', icon: TRACKER_ICON_SVG },
};
/** Sidebar order, top to bottom. */
const ORDER: TrackerPage[] = ['report', 'loans'];

function pageOf(hash: string): TrackerPage | null {
  return ORDER.find((p) => PAGES[p].hash === hash) ?? null;
}
/** Sidebar links we try, in order, to find where the menu is and copy its look. */
const ANCHOR_ROUTES = ['/schedules', '/reports', '/budget'];

declare global {
  interface Window {
    __abAssetTracker?: { open(loanId?: number): void; openReport(): void; close(): void };
  }
}

let warned = false;
function warnOnce(message: string, err?: unknown) {
  if (warned) return;
  warned = true;
  console.info(`${LOG} ${message}. Actual works normally; the tracker's sidebar items are hidden.`, err ?? '');
}

function visible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/**
 * Visible sidebar links: `anchor` is the one to insert after, `template` the
 * one to copy, which must not be the current page or our items would look
 * selected too.
 */
function findSidebarLinks(): { anchor: HTMLAnchorElement; template: HTMLAnchorElement } | null {
  const links: HTMLAnchorElement[] = [];
  for (const route of ANCHOR_ROUTES) {
    document.querySelectorAll<HTMLAnchorElement>(`a[href="${route}"]`).forEach((a) => {
      // The sidebar sits on the left; skip links elsewhere (e.g. in page content).
      if (!a.closest(`[${ITEM_ATTR}], [${LIST_ATTR}]`) && visible(a) && a.getBoundingClientRect().left < window.innerWidth / 3) links.push(a);
    });
  }
  const anchor = links[0];
  if (!anchor) return null;
  return { anchor, template: links.find((a) => a.getAttribute('aria-current') !== 'page') ?? anchor };
}

/** The tall, narrow ancestor of a sidebar link: the sidebar itself. */
function findSidebar(link: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null = link;
  while (el && el !== document.body) {
    const r = el.getBoundingClientRect();
    if (r.height >= window.innerHeight * 0.6 && r.width < Math.min(420, window.innerWidth * 0.5)) return el;
    el = el.parentElement;
  }
  return null;
}

/**
 * Actual's top bar (sync status, notifications, help) to the right of the
 * sidebar: the outermost short, wide element at the top of the window.
 */
function findTitlebar(left: number): HTMLElement | null {
  let el = document.elementFromPoint(window.innerWidth - 24, 6) as HTMLElement | null;
  let bar: HTMLElement | null = null;
  while (el && el !== document.body) {
    const r = el.getBoundingClientRect();
    if (r.height >= 120) break;
    if (r.top <= 1 && r.width >= (window.innerWidth - left) * 0.5) bar = el;
    el = el.parentElement;
  }
  return bar;
}

/**
 * The top bar's page-specific part: everything before its flexible spacer
 * (e.g. the Budget page's month-count picker). The global controls after the
 * spacer stay. A sidebar/menu toggle is kept wherever it is.
 */
function pageSpecificTitlebarParts(bar: HTMLElement): HTMLElement[] {
  const parts: HTMLElement[] = [];
  for (const child of Array.from(bar.children) as HTMLElement[]) {
    if (Number.parseFloat(getComputedStyle(child).flexGrow) >= 1) return parts;
    const keep = Array.from(child.querySelectorAll('[aria-label]')).some((e) => /sidebar|menu/i.test(e.getAttribute('aria-label') ?? ''));
    if (!keep) parts.push(child);
  }
  return []; // no spacer found: the layout isn't what we expect, so touch nothing
}

/**
 * Actual's privacy mode, read from its top bar button ("Enable privacy mode"
 * / "Disable privacy mode"). Null when the button can't be found.
 */
function actualPrivacyEnabled(): boolean | null {
  const button = document.querySelector('button[aria-label*="privacy" i]');
  return button ? /disable/i.test(button.getAttribute('aria-label') ?? '') : null;
}

function buildItem(template: HTMLAnchorElement, page: TrackerPage): HTMLAnchorElement {
  const { label: text, hash, icon: iconSvg } = PAGES[page];
  const item = template.cloneNode(true) as HTMLAnchorElement;
  item.setAttribute(ITEM_ATTR, page);
  item.removeAttribute('aria-current');
  item.href = hash;
  item.title = text;

  // Replace the label: the deepest text node that has visible text.
  const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
  let label: Text | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent?.trim()) label = n as Text;
  if (label) label.textContent = text;
  else item.append(text);

  // Swap the icon, keeping the size and classes Actual gave the original.
  const oldIcon = item.querySelector('svg');
  if (oldIcon) {
    const tpl = document.createElement('template');
    tpl.innerHTML = iconSvg;
    const icon = tpl.content.firstElementChild as SVGElement;
    for (const attr of ['class', 'style', 'width', 'height']) {
      const v = oldIcon.getAttribute(attr);
      if (v !== null) icon.setAttribute(attr, v);
    }
    oldIcon.replaceWith(icon);
  }
  return item;
}

function start() {
  const client = createClient();
  let host: HTMLDivElement | null = null;
  let app: MountedApp | null = null;
  const items: Partial<Record<TrackerPage, HTMLAnchorElement>> = {};
  /** The page on screen, or null while Actual's own page shows. */
  let openPage: TrackerPage | null = null;
  /** Any of our sidebar items, to find the sidebar from. */
  const anyItem = () => ORDER.map((p) => items[p]).find((i) => i?.isConnected) ?? null;
  let listHost: HTMLDivElement | null = null;
  let list: MountedSidebar | null = null;
  let openPath: string | null = null;
  let themeTimer = 0;

  // Page-specific top bar controls hidden while the loans screen is open.
  const hiddenParts = new Set<HTMLElement>();
  const showTitlebarParts = () => {
    for (const el of hiddenParts) el.style.visibility = '';
    hiddenParts.clear();
  };

  const layout = () => {
    const item = anyItem();
    if (!host || !item) return;
    const sidebar = findSidebar(item);
    const left = sidebar ? Math.round(sidebar.getBoundingClientRect().right) : 0;
    // Hidden elements aren't hit-tested, so measure Actual's top bar under us.
    host.style.visibility = 'hidden';
    const bar = findTitlebar(left);
    host.style.visibility = '';
    // Cover the whole content area, including the strip behind Actual's
    // see-through top bar (pages draw there too), and start our content
    // below the bar. The bar itself stays on top and usable.
    const top = bar ? Math.round(bar.getBoundingClientRect().bottom) : 0;
    Object.assign(host.style, { left: `${left}px`, top: '0px', right: '0px', bottom: '0px' });
    host.style.setProperty('--mt-top', `${top}px`);
    if (bar) {
      for (const el of pageSpecificTitlebarParts(bar)) {
        if (hiddenParts.has(el)) continue;
        el.style.visibility = 'hidden';
        hiddenParts.add(el);
      }
    }
  };

  const syncPrivacy = () => {
    const on = actualPrivacyEnabled() ?? false;
    app?.setPrivacy(on);
    list?.setPrivacy(on);
  };

  // While one of our screens is open, the sidebar should show its item as the
  // current page, not the page underneath. Actual marks its current link
  // with a 4px left border and the selected text color, on top of classes
  // that differ per kind of link (menu items, accounts, More's sub-items).
  // So never move classes between links: hide the current link's selected
  // look with inline styles, draw it on Loans the same way, and remove both
  // on close. Swapping classes once gave an account link the menu items'
  // font, size and padding (and Loans an account's).
  const demoted = new Set<HTMLAnchorElement>();

  const restoreDemoted = () => {
    for (const link of demoted) {
      link.style.borderLeftColor = '';
      link.style.color = '';
      const dot = link.querySelector<HTMLElement>('.dot');
      if (dot) dot.style.transform = '';
      // After Back/Forward the page may have changed under us; then Actual has
      // moved on and the link should stay unselected.
      if (link.pathname === location.pathname) link.setAttribute('aria-current', 'page');
    }
    demoted.clear();
  };

  const unmark = (item: HTMLAnchorElement) => {
    item.removeAttribute('aria-current');
    item.style.boxShadow = '';
    item.style.color = '';
  };

  const markActive = (active: boolean) => {
    for (const page of ORDER) if (items[page] && (!active || page !== openPage)) unmark(items[page]);
    const item = active && openPage ? items[openPage] : undefined;
    if (!item) {
      if (!active) restoreDemoted();
      return;
    }
    item.setAttribute('aria-current', 'page');
    // Actual's selected look is a 4px border inside the same total width;
    // an inset shadow draws it without moving the label.
    item.style.boxShadow = 'inset 4px 0 0 var(--color-sidebarItemTextSelected, #8719e0)';
    item.style.color = 'var(--color-sidebarItemTextSelected, #8719e0)';
    const sidebar = findSidebar(item);
    sidebar?.querySelectorAll<HTMLAnchorElement>(`a[aria-current="page"]:not([${ITEM_ATTR}])`).forEach((link) => demoted.add(link));
    // Re-applied on every call in case Actual re-rendered the links. Selected
    // links keep their 4px border (Actual took it out of the padding), so
    // making it transparent leaves the text exactly where it was.
    for (const link of demoted) {
      if (!link.isConnected) {
        demoted.delete(link);
        continue;
      }
      link.removeAttribute('aria-current');
      link.style.borderLeftColor = 'transparent';
      link.style.color = 'var(--color-sidebarItemText)';
      // A bank-connected account's status dot slides left when selected.
      const dot = link.querySelector<HTMLElement>('.dot');
      if (dot) dot.style.transform = 'none';
    }
  };

  const pushHash = (hash: string) => {
    if (location.hash !== hash) history.pushState(history.state, '', `${location.pathname}${location.search}${hash}`);
  };

  const open = (page: TrackerPage, loanId?: number) => {
    if (!host) {
      host = document.createElement('div');
      host.id = 'ab-asset-tracker';
      // Above page content (Schedules' sticky header is 200), below Actual's
      // own chrome, menus and notifications (501 and up).
      Object.assign(host.style, {
        position: 'fixed',
        zIndex: '500',
        overflow: 'hidden',
        background: 'var(--color-pageBackground, #f4f5f8)',
      });
      document.body.appendChild(host);
      app = mountTrackerApp(host, {
        client,
        initialPage: page,
        initialLoan: loanId ?? null,
        onChange: () => list?.refresh(),
        onSelect: (id) => list?.setCurrent(openPath === null ? null : id),
      });
    } else {
      app?.showPage(page);
      if (loanId !== undefined) app?.selectLoan(loanId);
    }
    // Not the `hidden` attribute: Actual's CSS overrides its display:none.
    host.style.display = 'block';
    pushHash(PAGES[page].hash);
    openPath = location.pathname;
    openPage = page;
    app?.syncTheme();
    syncPrivacy();
    layout();
    markActive(true);
    window.clearInterval(themeTimer);
    // Follow theme switches and leave when Actual navigates somewhere else.
    themeTimer = window.setInterval(() => {
      app?.syncTheme();
      syncPrivacy();
      if (location.pathname !== openPath) close();
    }, 800);
  };

  /** `dropHash` when nothing else is changing the URL (Actual's own links do). */
  const close = ({ dropHash = false } = {}) => {
    window.clearInterval(themeTimer);
    if (host) host.style.display = 'none';
    list?.setCurrent(null);
    showTitlebarParts();
    openPath = null;
    openPage = null;
    markActive(false);
    if (dropHash && pageOf(location.hash)) history.replaceState(history.state, '', `${location.pathname}${location.search}`);
  };

  // Back and Forward across the #loans and #email-report entries.
  window.addEventListener('popstate', () => {
    const page = pageOf(location.hash);
    if (page && page !== openPage && items[page]) open(page);
    else if (!page && openPath !== null) close();
  });

  /** The loans listed under the sidebar item, like Actual lists accounts. */
  const ensureList = () => {
    const item = items.loans;
    if (!item?.isConnected || (listHost?.isConnected && listHost.previousElementSibling === item)) return;
    if (!listHost) {
      listHost = document.createElement('div');
      listHost.setAttribute(LIST_ATTR, '');
      list = mountSidebarLoans(listHost, client, (loanId) => open('loans', loanId));
      syncPrivacy();
    }
    item.insertAdjacentElement('afterend', listHost);
  };

  const ensureItems = () => {
    ensureList();
    if (ORDER.every((p) => items[p]?.isConnected)) return;
    const found = findSidebarLinks();
    if (!found) return; // not logged in yet, a modal is up, or mobile layout
    // Rebuild both, so they stay together and in order.
    let after: Element = found.anchor;
    for (const page of ORDER) {
      items[page]?.remove();
      const item = buildItem(found.template, page);
      item.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (openPage !== page) open(page);
      });
      after.insertAdjacentElement('afterend', item);
      items[page] = item;
      after = item;
    }
    ensureList();
    if (openPath !== null) markActive(true);
    else {
      // Reloaded or bookmarked with a screen open.
      const page = pageOf(location.hash);
      if (page) open(page);
    }
  };

  // Following any of Actual's links (sidebar, top bar) leaves our
  // screens. Clicks inside it are retargeted to `host`, so they don't count.
  document.addEventListener(
    'click',
    (e) => {
      if (!(e.target instanceof Element)) return;
      // Follow Actual's privacy toggle right away rather than on the next tick.
      // Actual relabels the button once it has saved the setting, so check a few times.
      if (e.target.closest('button[aria-label*="privacy" i]')) for (const ms of [50, 300, 1000]) window.setTimeout(syncPrivacy, ms);
      if (openPath === null || host?.contains(e.target) || listHost?.contains(e.target)) return;
      const link = e.target.closest('a[href]');
      if (link && !link.hasAttribute(ITEM_ATTR)) close();
    },
    true,
  );

  let queued = false;
  const observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      try {
        ensureItems();
        if (openPath !== null) {
          layout();
          markActive(true);
        }
      } catch (err) {
        observer.disconnect();
        warnOnce('Stopped after an unexpected error', err);
      }
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', () => openPath !== null && layout());
  ensureItems();

  window.__abAssetTracker = {
    open: (loanId?: number) => open('loans', loanId),
    openReport: () => open('report'),
    close: () => close({ dropHash: true }),
  };

  // Tell the user once if the sidebar never shows up after login.
  window.setTimeout(() => {
    if (!anyItem() && document.querySelector('a[href="/accounts"], a[href="/budget"]')) {
      warnOnce('Could not find a sidebar link to attach to');
    }
  }, 15_000);
}

function safeStart() {
  try {
    if (!window.__abAssetTracker) start();
  } catch (err) {
    warnOnce('Failed to start', err);
  }
}

if (document.body) safeStart();
else document.addEventListener('DOMContentLoaded', safeStart, { once: true });
