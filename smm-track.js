/*
 * Spark My Marketing — funnel event log for /challenge-a and /challenge-b.
 * Cookieless: the visit ID is random, lives only in this page's memory, and is never stored.
 *
 * Every event goes to the Apps Script web app as action=step with:
 *   vid, page, event, detail, utm_content, utm_term, dev, app      (the Steps tab columns)
 *   variant (A/B), likely_bot (yes/no), n (event number in this visit), eid (vid-n, unique per event)
 * The last four are extra: the sheet keeps them only if the script writes them. The page_view
 * detail repeats the variant, likely_bot and user agent, so they're in the log either way.
 *
 * Events from this file:
 *   page_view      on load. detail: variant=A;vis=visible;likely_bot=no;ua=<user agent, max 200>
 *   page_shown     a page loaded out of sight (Meta preloading, background tab) was first shown. detail: secs waited
 *   tool_seen      the Buzzword Swipe card is 40% on screen
 *   scrolled_50 / scrolled_90
 *   left           first time the visitor leaves (app switch, tab switch, close). detail: secs on screen;max scroll %;touched y/n
 *   returned       came back after "left". detail: secs away
 *   left_again     left again after "returned". detail: total secs on screen;max scroll %;touched y/n
 *   left_unseen    the page went away without ever being shown (a preload nobody opened). detail: secs since load
 *   cta_clicked    a button or link marked data-smm-click was clicked. detail: its name (e.g. knot_button)
 * The tool and the forms (buzzword.js) add industry_picked, buzzwords_picked, example_viewed, swiped,
 * reached_form, form_submitted, form_error through window.smmTrack(event, detail).
 */
(function () {
  var WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbyeWHm1OKpKIgedWI3Hc1NwlnSYwPKy1vIF-GIys6JGUEjYF1lH0sQYTh99Vf-9E7A/exec'; // Apps Script web app URL, ends in /exec

  var q = new URLSearchParams(location.search);
  var ua = navigator.userAgent || '';

  // Which app the page is open in, from the user agent:
  //   instagram: "Instagram" (Instagram's in-app browser)
  //   facebook:  FBAN / FBAV / FB_IAB / FB4A / FBIOS (Facebook's in-app browser; Messenger's too)
  //   threads:   "Barcelona" (Threads' in-app browser)
  //   webview:   another app's built-in browser (Android "; wv)", or an iPhone/iPad browser without Safari's token)
  //   browser:   a normal browser (Safari, Chrome, ...)
  var app = /Instagram/i.test(ua) ? 'instagram'
          : /FBAN|FBAV|FB_IAB|FB4A|FBIOS/i.test(ua) ? 'facebook'
          : /Barcelona/i.test(ua) ? 'threads'
          : (/; wv\)/.test(ua) || (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua))) ? 'webview'
          : 'browser';
  var dev = /Mobi|Android|iPhone|iPad/i.test(ua) ? 'mobile' : 'desktop';

  // Automated visitors (Meta's ad review and link checkers, search and SEO crawlers, test tools).
  // Rows are kept and marked likely_bot=yes, never dropped.
  var botWhy = '';
  if (/facebookexternalhit|facebookcatalog|meta-externalagent|meta-externalfetcher|meta-webindexer|Facebot/i.test(ua)) botWhy = 'meta-crawler';
  else if (/\bbot\b|[a-z]bot\/|crawler|spider|slurp|HeadlessChrome|PhantomJS|Lighthouse|Chrome-Lighthouse|PageSpeed|GTmetrix|Google-InspectionTool|Google-Read-Aloud|AdsBot|python|curl|wget|okhttp|axios|node-fetch|Go-http-client|Java\//i.test(ua)) botWhy = 'bot-ua';
  else if (navigator.webdriver) botWhy = 'webdriver';
  else if (dev === 'mobile' && /iPhone|iPad|Android/.test(ua) && navigator.maxTouchPoints === 0) botWhy = 'no-touch';
  var likelyBot = botWhy ? 'yes' : 'no';

  var variant = ((document.body && document.body.getAttribute('data-variant')) ||
                 (/challenge-([ab])/i.exec(location.pathname) || [])[1] || '').toUpperCase();

  var vid = Math.random().toString(36).slice(2, 12);
  while (vid.length < 8) vid += Math.floor(Math.random() * 10);
  var seq = 0;
  var sent = {};

  function send(params) {
    var url = WEBAPP_URL + '?' + new URLSearchParams(params).toString();
    if (window.fetch) {
      fetch(url, { method: 'GET', mode: 'no-cors', keepalive: true, credentials: 'omit' }).catch(function () {});
    } else {
      new Image().src = url;
    }
  }

  // Events that can happen more than once per visit, and how they are counted:
  //   swiped: first only. reached_form / form_submitted / form_error: once per form (buzzword.js passes the form as key).
  //   returned / left_again: each time (they are capped by the leave logic below).
  var REPEAT = { returned: 1, left_again: 1 };
  // key (optional): what makes a repeat of the same event count separately, e.g. which form.
  window.smmTrack = function (event, detail, key) {
    try {
      if (Array.isArray(detail)) detail = detail.join(',');
      detail = detail == null ? '' : String(detail);
      if (!REPEAT[event]) {
        var k = key ? event + '|' + key : event;
        if (sent[k]) return;
        sent[k] = true;
      }
      seq++;
      send({
        action: 'step',
        vid: vid,
        page: location.pathname,
        event: event,
        detail: detail,
        utm_content: q.get('utm_content') || '',
        utm_term: q.get('utm_term') || '',
        dev: dev,
        app: app,
        variant: variant,
        likely_bot: likelyBot,
        n: seq,
        eid: vid + '-' + seq
      });
    } catch (e) {}
  };

  // Visibility: Meta's apps can load an ad's landing page before anyone taps it, and browsers can
  // open pages in the background. Time on page only counts while the page is actually shown.
  var isHidden = function () { return document.visibilityState === 'hidden' || document.prerendering === true; };
  var loadedAt = Date.now();
  var startHidden = isHidden();

  // Arrival (the Steps tab), then the visit ping (the Visits tab) with the same visit id.
  try {
    window.smmTrack('page_view',
      'variant=' + variant +
      ';vis=' + (document.prerendering ? 'prerender' : startHidden ? 'hidden' : 'visible') +
      ';likely_bot=' + likelyBot + (botWhy ? '(' + botWhy + ')' : '') +
      ';ua=' + ua.slice(0, 200));
  } catch (e) {}
  try {
    var ref = '';
    try { ref = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) {}
    send({
      action: 'visit',
      vid: vid,
      page: location.pathname,
      utm_source: q.get('utm_source') || '',
      utm_medium: q.get('utm_medium') || '',
      utm_campaign: q.get('utm_campaign') || '',
      utm_content: q.get('utm_content') || '',
      utm_term: q.get('utm_term') || '',
      ref: ref,
      dev: dev,
      app: app
    });
  } catch (e) {}

  // Attention signals: tool seen, scroll depth, time on page, leaving and coming back.
  try {
    var maxPct = 0;
    var touched = false;
    var onScreenMs = 0;                       // total time the page was shown
    var shownSince = startHidden ? 0 : loadedAt;
    var everShown = !startHidden;
    var away = false, awaySince = 0, leaves = 0, MAX_LEAVES = 20;

    var scrollPct = function () {
      var doc = document.documentElement;
      var full = Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0);
      if (!full) return 0;
      return Math.min(100, Math.round(100 * (window.scrollY + window.innerHeight) / full));
    };
    var onScroll = function () {
      if (isHidden()) return;                 // a page nobody is looking at doesn't count as read
      var pct = scrollPct();
      if (pct > maxPct) maxPct = pct;
      if (pct >= 50) window.smmTrack('scrolled_50');
      if (pct >= 90) window.smmTrack('scrolled_90');
    };
    window.addEventListener('scroll', function () { touched = true; onScroll(); }, { passive: true });
    ['pointerdown', 'touchstart', 'keydown', 'wheel'].forEach(function (t) {
      window.addEventListener(t, function () { touched = true; }, { passive: true, capture: true });
    });

    // The tool card carries the attribute data-smm-tool.
    var toolIO = null;
    var watchTool = function () {
      var tool = document.querySelector('[data-smm-tool]');
      if (!tool || !('IntersectionObserver' in window) || toolIO) return;
      toolIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting && !isHidden()) { window.smmTrack('tool_seen'); toolIO.disconnect(); }
        });
      }, { threshold: 0.4 });
      toolIO.observe(tool);
    };

    var secsOnScreen = function () {
      var ms = onScreenMs + (shownSince ? Date.now() - shownSince : 0);
      return Math.min(99999, Math.round(ms / 1000));
    };
    var leave = function () {
      if (away) return;                       // visibilitychange and pagehide both fire when closing: count once
      if (!everShown) {                       // a preload that was never opened
        away = true;
        window.smmTrack('left_unseen', Math.min(99999, Math.round((Date.now() - loadedAt) / 1000)));
        return;
      }
      onScroll();
      if (shownSince) { onScreenMs += Date.now() - shownSince; shownSince = 0; }
      away = true; awaySince = Date.now();
      if (leaves >= MAX_LEAVES) return;
      leaves++;
      window.smmTrack(leaves === 1 ? 'left' : 'left_again', secsOnScreen() + ';' + maxPct + ';' + (touched ? 'y' : 'n'));
    };
    var back = function () {
      if (isHidden()) return;
      if (!everShown) {                       // first time on screen
        everShown = true; shownSince = Date.now();
        window.smmTrack('page_shown', Math.round((Date.now() - loadedAt) / 1000));
        onScroll();
        if (toolIO) { toolIO.disconnect(); toolIO = null; watchTool(); }
        return;
      }
      if (!away) return;
      away = false; shownSince = Date.now();
      if (leaves && leaves < MAX_LEAVES) window.smmTrack('returned', Math.round((Date.now() - awaySince) / 1000));
    };
    // Buttons and links marked data-smm-click="name": cta_clicked, detail name (once per name)
    document.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-smm-click]') : null;
      if (t) { touched = true; window.smmTrack('cta_clicked', t.getAttribute('data-smm-click'), t.getAttribute('data-smm-click')); }
    }, true);
    document.addEventListener('visibilitychange', function () { if (isHidden()) leave(); else back(); });
    document.addEventListener('prerenderingchange', back);
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', function (e) { if (e.persisted) back(); }); // back/forward cache

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { onScroll(); watchTool(); });
    } else {
      onScroll(); watchTool();
    }
  } catch (e) {}

  // Returns a Promise of { n, moment, buzzword, momentPct } or { n } (too few
  // swipes yet), or null on any error. Never show a number when momentPct is missing.
  window.smmSwipeTally = function () {
    try {
      return fetch(WEBAPP_URL + '?action=tally', { method: 'GET', credentials: 'omit' })
        .then(function (r) { return r.json(); })
        .catch(function () { return null; });
    } catch (e) {
      return Promise.resolve(null);
    }
  };
})();
