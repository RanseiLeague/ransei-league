// Shared by the shell pages: footer (build stamp, delete local data), legal acknowledgement.
(function () {
  const ACK_KEY = 'conquest.legalAck.v1';
  const MINE = /^(conquest[.-]|skirmish\.|tip\.|draft\.|gallery\.)/;   // this origin is shared with the rest of the site: only our own keys are touched
  const TELEMETRY_KEYS = ['conquest.telemetry.optin', 'conquest.telemetry.asked', 'conquest.telemetry.pending'];   // same names as labs/shared/telemetry/config.js
  const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const shell = window.cqShell = {
    acknowledged: () => lsGet(ACK_KEY) === '1',
    setAcknowledged() { lsSet(ACK_KEY, '1'); },
    async deleteLocalData() {
      for (const k of TELEMETRY_KEYS) { try { localStorage.removeItem(k); } catch {} }   // the run-report choice, the first-launch answer and any unsent report: named explicitly, not only by the prefix below
      try { const ks = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (MINE.test(k)) ks.push(k); } ks.forEach(k => localStorage.removeItem(k)); } catch {}
      try { const root = await navigator.storage.getDirectory(); try { await root.removeEntry('conquest-pack', { recursive: true }); } catch {} } catch {}
      try { if (indexedDB.databases) { for (const d of await indexedDB.databases()) if (/^conquest/.test(d.name)) indexedDB.deleteDatabase(d.name); } else indexedDB.deleteDatabase('conquest-pack'); } catch {}
      try { for (const k of await caches.keys()) if (/^conquest/.test(k)) await caches.delete(k); } catch {}
      try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch {}
    },
  };
  document.addEventListener('DOMContentLoaded', () => {
    const stamp = document.getElementById('stamp');
    if (stamp) fetch('version.json', { cache: 'no-store' }).then(r => r.json()).then(v => { stamp.textContent = v.version; }).catch(() => { stamp.textContent = 'unknown'; });
    const del = document.getElementById('deleteLocal');
    if (del) del.addEventListener('click', async () => {
      if (!confirm('Delete everything this site stored in this browser (built game data, saved runs, settings, the legal checkbox, your run-report choice and any unsent run report)? You can rebuild it from your ROM. This cannot delete anonymous run reports that were already sent: they are not tied to you, so they cannot be found.')) return;
      await shell.deleteLocalData(); location.reload();
    });
  });
})();
