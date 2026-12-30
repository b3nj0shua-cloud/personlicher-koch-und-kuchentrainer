// Mobiltest für Rezeptseiten.
// Aufruf: node _test-mobil.js <pfad-zur-seite.html> <ausgabe-ordner>
// Prüft: Seite lädt ohne JS-Fehler, Tabs, Portionen, Stückzahl-Eingabe (+/−, Feld, Schnellwahl, Grenzen),
// Variante (Schalter), Haken, alle Schritte, Timer,
// Fertig-Karte, Infos, kein seitliches Überlaufen. Läuft hell und dunkel, auf 390x844 und 360x740.
// Macht Screenshots in den Ausgabe-Ordner. Exit-Code 1 bei Fehlern.
const { chromium } = require('playwright');
const path = require('path');

(async () => {
  if (!process.argv[2]) { console.error('Aufruf: node _test-mobil.js <seite.html> <ausgabe-ordner>'); process.exit(2); }
  const file = path.resolve(process.argv[2]);
  const out = path.resolve(process.argv[3] || '.') + '/';

  const browser = await chromium.launch();
  const errors = [];
  const log = (...a) => console.log(...a);

  const views = [
    { width: 390, height: 844, scheme: 'light', tag: '390-hell' },
    { width: 390, height: 844, scheme: 'dark', tag: '390-dunkel' },
    { width: 360, height: 740, scheme: 'light', tag: '360-hell' }
  ];

  for (const vp of views) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1,
      isMobile: true, hasTouch: true, colorScheme: vp.scheme
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`[${vp.tag}] PAGEERROR ${e.message}`));
    page.on('console', m => {
      // Font-/Netzwerkfehler (Sandbox ohne Internet) zählen nicht
      if (m.type() === 'error' && !/fonts\.g|ERR_|403|Failed to load resource/.test(m.text())) errors.push(`[${vp.tag}] CONSOLE ${m.text()}`);
    });
    await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);

    // Tab Zutaten
    await page.screenshot({ path: `${out}${vp.tag}-1-zutaten.png`, fullPage: true });
    const rows = await page.locator('label.row').count();
    log(`[${vp.tag}] Zutaten-Zeilen: ${rows}`);
    if (rows) { await page.locator('label.row').first().click(); }
    const seg = page.locator('.seg button');
    for (let i = 0; i < await seg.count(); i++) { await seg.nth(i).click(); await page.waitForTimeout(80); }

    // Stückzahl-Eingabe (nur Seiten mit `stueck`)
    async function bad(where) {
      const txt = await page.evaluate(() => document.body.innerText);
      if (/NaN|undefined|null|\?\?|\[object/.test(txt)) errors.push(`[${vp.tag}] Unsinn im Text (${where}): ` + (txt.match(/.{0,30}(NaN|undefined|null|\?\?|\[object).{0,30}/) || [''])[0].replace(/\n/g, ' '));
    }
    async function setN(v) {
      await page.click('#t-zutaten');
      await page.fill('#nin', String(v));
      await page.locator('#nin').dispatchEvent('change');
      await page.waitForTimeout(120);
    }
    const hasN = await page.locator('#nin').count();
    if (hasN) {
      const mn = +(await page.getAttribute('#nin', 'min')), mx = +(await page.getAttribute('#nin', 'max'));
      const start = +(await page.inputValue('#nin'));
      await page.click('[data-act=inc]');
      if (+(await page.inputValue('#nin')) !== Math.min(mx, start + 1)) errors.push(`[${vp.tag}] + zählt nicht hoch`);
      await page.click('[data-act=dec]');
      if (+(await page.inputValue('#nin')) !== start) errors.push(`[${vp.tag}] − zählt nicht runter`);
      await setN(mn);
      if (!(await page.locator('[data-act=dec]').isDisabled())) errors.push(`[${vp.tag}] − bei Minimum nicht gesperrt`);
      await setN(mx);
      if (!(await page.locator('[data-act=inc]').isDisabled())) errors.push(`[${vp.tag}] + bei Maximum nicht gesperrt`);
      await setN(999);
      if (+(await page.inputValue('#nin')) !== mx) errors.push(`[${vp.tag}] 999 wird nicht auf ${mx} begrenzt`);
      await setN(0);
      if (+(await page.inputValue('#nin')) !== mn) errors.push(`[${vp.tag}] 0 wird nicht auf ${mn} begrenzt`);
      await setN(4.6);
      if (+(await page.inputValue('#nin')) !== 5) errors.push(`[${vp.tag}] 4,6 wird nicht auf 5 gerundet`);
      const quick = page.locator('[data-act=setn]');
      if (await quick.count()) {
        await quick.nth(1).click();
        const pressed = await page.locator('[data-act=setn][aria-pressed=true]').count();
        if (pressed !== 1) errors.push(`[${vp.tag}] Schnellwahl markiert nicht genau eine Taste`);
      }
      const seen = {};
      for (const v of [1, 2, 3, 6, 7, 9, 12]) {
        await setN(v);
        await bad('Zutaten n=' + v);
        seen[v] = await page.$$eval('label.row', rs => rs.map(r => r.querySelector('b').innerText + ' = ' + r.querySelector('.qty').innerText));
        await page.click('#t-kochen');
        const sub = await page.locator('#sub').innerText();
        if (!sub.includes(String(v))) errors.push(`[${vp.tag}] Untertitel nennt ${v} nicht: ${sub}`);
        while (await page.locator('#bprev').isEnabled()) await page.click('#bprev');
        let guard = 0;
        const shots = vp.tag === '390-hell' && (v === 1 || v === 9 || v === 12);
        while (guard++ < 40) {
          await bad(`Schritt ${guard} bei n=${v}`);
          if (shots) {
            await page.waitForTimeout(450);
            const title = await page.locator('.step h2').first().innerText().catch(() => '');
            if (/Teig ausrollen|schneiden|Schnecke formen|Backen/.test(title)) await page.screenshot({ path: `${out}${vp.tag}-n${v}-schritt-${String(guard).padStart(2, '0')}.png` });
          }
          const lab = (await page.locator('#bnext').innerText()).trim();
          if (lab === 'Von vorn') break;
          await page.click('#bnext');
        }
        if (shots) {
          await page.click('#t-zutaten'); await page.waitForTimeout(400);
          await page.screenshot({ path: `${out}${vp.tag}-n${v}-zutaten.png`, fullPage: true });
        }
      }
      if (vp.tag === '390-hell') for (const v of [1, 3, 6, 12]) log(`  n=${v}: ` + seen[v].join(' | '));
      await setN(start);
    }

    async function walk(label) {
      await page.click('#t-kochen');
      // zurück zum ersten Schritt
      while (await page.locator('#bprev').isEnabled()) await page.click('#bprev');
      let n = 0;
      while (n < 40) {
        n++;
        await page.waitForTimeout(500); // Einblend-Animation abwarten
        await page.screenshot({ path: `${out}${vp.tag}-${label}-schritt-${String(n).padStart(2, '0')}.png` });
        const tb = page.locator('[data-act=tstart]');
        if (await tb.count()) {
          const id = await tb.first().getAttribute('data-id');
          const before = await page.locator('#tbig-' + id).innerText();
          await tb.first().dispatchEvent('click');
          await page.waitForTimeout(1300);
          const after = await page.locator('#tbig-' + id).innerText();
          const pill = await page.locator('#pill').isVisible();
          log(`[${vp.tag}/${label}] Timer ${id}: ${before} -> ${after}, Pille sichtbar: ${pill}`);
          if (before === after) errors.push(`[${vp.tag}/${label}] Timer ${id} läuft nicht`);
          await tb.first().dispatchEvent('click'); // Pause
          await page.locator('[data-act=treset]').first().dispatchEvent('click');
        }
        const lab = (await page.locator('#bnext').innerText()).trim();
        if (lab === 'Von vorn') break;
        await page.click('#bnext');
      }
      log(`[${vp.tag}/${label}] Schritte durchlaufen (inkl. Fertig-Karte): ${n}`);
      if (n >= 40) errors.push(`[${vp.tag}/${label}] Fertig-Karte nie erreicht`);
    }

    // Variante (Schalter) im Standardzustand und umgeschaltet testen
    await walk('a');
    const opt = page.locator('label.sw');
    if (await opt.count()) {
      await page.click('#t-zutaten');
      await opt.click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${out}${vp.tag}-1b-zutaten-variante.png`, fullPage: true });
      await walk('b');
      await page.click('#t-infos');
      await page.screenshot({ path: `${out}${vp.tag}-3b-infos-variante.png`, fullPage: true });
    }

    await page.click('#t-infos');
    await page.screenshot({ path: `${out}${vp.tag}-3-infos.png`, fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    if (overflow) errors.push(`[${vp.tag}] Seite läuft seitlich über`);
    await ctx.close();
  }

  log(errors.length ? 'FEHLER:\n' + errors.join('\n') : 'OK: keine Fehler');
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})();
