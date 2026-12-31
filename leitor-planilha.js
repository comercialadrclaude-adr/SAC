/* Leitor de .xlsx rápido e leve e a guarda do que já foi lido, o mesmo arquivo no DRE e no SAC (31/12/2026).
   - Abre o arquivo por pedaços: lê só o índice do zip e depois cada parte, descompactada pelo próprio navegador, fora da tela.
   - Entrega linha a linha: onRow(linha, nº, ctl). Devolver false para a leitura. ctl.so([índices]) diz quais colunas interessam dali
     em diante; as outras nem são convertidas.
   - Os valores são os do leitor anterior: número, texto, verdadeiro/falso, sem converter datas. */
(function (raiz) {
  "use strict";
  const decodeEnt = s => s.indexOf('&') < 0 ? s : s.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (m, e) => {
    if (e === 'amp') return '&'; if (e === 'lt') return '<'; if (e === 'gt') return '>';
    if (e === 'quot') return '"'; if (e === 'apos') return "'";
    return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });
  const LETRAS = new Map();
  function coluna(letras) {
    let n = LETRAS.get(letras);
    if (n === undefined) { n = 0; for (let i = 0; i < letras.length; i++) n = n * 26 + letras.charCodeAt(i) - 64; LETRAS.set(letras, --n); }
    return n;
  }
  const bytesDe = async (file, a, b) => new DataView(await file.slice(a, b).arrayBuffer());

  /* índice do zip: nome -> { ini, tam, metodo } (com zip64) */
  async function indice(file) {
    const base = Math.max(0, file.size - 65557), fim = await bytesDe(file, base, file.size);
    let p = fim.byteLength - 22; while (p >= 0 && fim.getUint32(p, true) !== 0x06054b50) p--;
    if (p < 0) throw new Error('o arquivo não é um .xlsx válido (zip sem índice)');
    let n = fim.getUint16(p + 10, true), tam = fim.getUint32(p + 12, true), ini = fim.getUint32(p + 16, true);
    if (n === 0xffff || tam === 0xffffffff || ini === 0xffffffff) {
      const loc = p - 20; if (loc < 0 || fim.getUint32(loc, true) !== 0x07064b50) throw new Error('índice do zip64 não encontrado');
      const pos = Number(fim.getBigUint64(loc + 8, true)), z = await bytesDe(file, pos, pos + 56);
      n = Number(z.getBigUint64(32, true)); tam = Number(z.getBigUint64(40, true)); ini = Number(z.getBigUint64(48, true));
    }
    const d = await bytesDe(file, ini, ini + tam), dec = new TextDecoder(), out = new Map();
    for (let i = 0, a = 0; i < n; i++) {
      if (d.getUint32(a, true) !== 0x02014b50) throw new Error('índice do zip corrompido');
      const ln = d.getUint16(a + 28, true), lx = d.getUint16(a + 30, true), lc = d.getUint16(a + 32, true);
      let c = d.getUint32(a + 20, true), u = d.getUint32(a + 24, true), o = d.getUint32(a + 42, true);
      for (let x = a + 46 + ln, fx = x + lx; x + 4 <= fx; ) {
        const id = d.getUint16(x, true), t = d.getUint16(x + 2, true); let q = x + 4;
        if (id === 1) { if (u === 0xffffffff) { u = Number(d.getBigUint64(q, true)); q += 8; } if (c === 0xffffffff) { c = Number(d.getBigUint64(q, true)); q += 8; } if (o === 0xffffffff) o = Number(d.getBigUint64(q, true)); }
        x += 4 + t;
      }
      const nome = dec.decode(new Uint8Array(d.buffer, d.byteOffset + a + 46, ln)).replace(/\\/g, '/').replace(/^\//, '');
      if (d.getUint16(a + 8, true) & 1) throw new Error('arquivo protegido por senha');
      out.set(nome, { local: o, tam: c, real: u, metodo: d.getUint16(a + 10, true) });
      a += 46 + ln + lx + lc;
    }
    return out;
  }
  async function fluxo(file, e) {
    const h = await bytesDe(file, e.local, e.local + 30), ini = e.local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const s = file.slice(ini, ini + e.tam).stream();
    if (e.metodo === 0) return s;
    if (e.metodo !== 8) throw new Error('compressão do .xlsx não suportada');
    return s.pipeThrough(new DecompressionStream('deflate-raw'));
  }
  const texto = async (file, e) => new Response(await fluxo(file, e)).text();
  const respira = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

  /* lê uma parte em blocos de ~1 MB de texto; consome(texto, ultimo) devolve o que sobrou, ou null para parar */
  async function blocos(file, e, consome, progresso) {
    let lidos = 0; const leitor = (await fluxo(file, e)).getReader(), dec = new TextDecoder(); let resto = '', partes = [], n = 0, t0 = performance.now();
    for (;;) {
      const { done, value } = await leitor.read();
      if (value) { partes.push(dec.decode(value, { stream: true })); n += value.length; lidos += value.length; }
      if (!done && n < 1048576) continue;
      if (done) partes.push(dec.decode());
      resto = consome(resto + partes.join(''), done); partes = []; n = 0;
      if (done) return;
      if (resto === null) { leitor.cancel().catch(() => {}); return; }
      if (progresso) progresso(e.real ? lidos / e.real * 100 : 0);
      if (performance.now() - t0 > 40) { await respira(); t0 = performance.now(); }
    }
  }

  async function abre(file) {
    const zip = await indice(file), x = { file, zip, abas: [] };
    const reserva = () => [...zip.keys()].filter(n => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort().map(p => ({ nome: p.replace(/^.*\/|\.xml$/g, ''), path: p }));
    const wb = zip.get('xl/workbook.xml'), rl = zip.get('xl/_rels/workbook.xml.rels');
    if (wb && rl) {
      const rels = {}, rx = await texto(file, rl); let m;
      const reR = /<Relationship\b[^>]*>/g; while ((m = reR.exec(rx))) { const id = /Id="([^"]+)"/.exec(m[0]), t = /Target="([^"]+)"/.exec(m[0]); if (id && t) rels[id[1]] = t[1]; }
      const wx = await texto(file, wb), reS = /<sheet\b[^>]*>/g;
      while ((m = reS.exec(wx))) {
        const nm = /name="([^"]*)"/.exec(m[0]), id = /r:id="([^"]+)"/.exec(m[0]); if (!nm || !id || !rels[id[1]]) continue;
        let t = rels[id[1]].replace(/^\//, ''); if (!t.startsWith('xl/')) t = 'xl/' + t;
        if (zip.has(t)) x.abas.push({ nome: decodeEnt(nm[1]), path: t });
      }
    }
    if (!x.abas.length) x.abas = reserva();
    return x;
  }

  /* textos compartilhados: guardados como vieram e convertidos só quando uma célula lida usa */
  async function textos(x) {
    if (x.textos) return x.textos;
    const bruto = [], feito = [], e = x.zip.get('xl/sharedStrings.xml');
    if (e) await blocos(x.file, e, (t, ultimo) => {
      let corte = t.length; if (!ultimo) { corte = t.lastIndexOf('</si>') + 5; if (corte < 5) return t; }
      const re = /<si>([\s\S]*?)<\/si>|<si\/>/g, seg = corte === t.length ? t : t.slice(0, corte); let m;
      while ((m = re.exec(seg))) bruto.push(m[1] || '');
      return t.slice(corte);
    });
    return x.textos = i => {
      let v = feito[i]; if (v !== undefined) return v;
      const b = bruto[i]; if (b === undefined) return undefined;
      let t = '';
      if (b) { const s = b.indexOf('<rPh') < 0 ? b : b.replace(/<rPh[\s\S]*?<\/rPh>/g, ''), tr = /<t[^>]*>([\s\S]*?)<\/t>/g; let k; while ((k = tr.exec(s))) t += k[1]; }
      return feito[i] = decodeEnt(t);
    };
  }

  async function linhas(x, path, onRow, progresso) {
    const e = x.zip.get(path); if (!e) throw new Error('Planilha não encontrada em ' + x.file.name);
    const txt = await textos(x); let n = 0, so = null; const ctl = { so: l => { so = new Set(l); } };
    const linha = (s, a, b) => {                                       // células entre a e b
      const r = []; let p = a;
      for (;;) {
        const c = s.indexOf('<c r="', p); if (c < 0 || c >= b) break;
        let i = c + 6, k = s.charCodeAt(i); while (k >= 65 && k <= 90) k = s.charCodeAt(++i);
        const fl = i; while (k >= 48 && k <= 57) k = s.charCodeAt(++i);
        if (fl === c + 6 || i === fl || k !== 34) { p = c + 6; continue; }
        const f = s.indexOf('>', i); if (s.charCodeAt(f - 1) === 47) { p = f + 1; continue; }
        const g = s.indexOf('</c>', f); if (g < 0 || g >= b) break; p = g + 4;
        const col = coluna(s.slice(c + 6, fl)); if (g === f + 1 || (so && !so.has(col))) continue;
        const ta = s.indexOf('t="', i), t = ta >= 0 && ta < f ? /^\w+/.exec(s.slice(ta + 3, f)) : null, tipo = t ? t[0] : 'n';
        let v = null;
        if (tipo === 'inlineStr') { const im = /<t[^>]*>([\s\S]*?)<\/t>/.exec(s.slice(f + 1, g)); v = im ? decodeEnt(im[1]) : null; }
        else {
          const va = s.indexOf('<v>', f); if (va < 0 || va >= g) continue; const vb = s.indexOf('</v>', va); if (vb < 0 || vb >= g) continue;
          const bruto = s.slice(va + 3, vb);
          if (tipo === 's') v = txt(+bruto); else if (tipo === 'str' || tipo === 'e') v = decodeEnt(bruto);
          else if (tipo === 'b') v = bruto === '1'; else { v = Number(bruto); if (Number.isNaN(v)) v = bruto; }
        }
        r[col] = v;
      }
      return r;
    };
    await blocos(x.file, e, s => {
      let p = 0, nv = -2, ni = -2;                                      // próximas posições de <v> e <is>
      for (;;) {
        const a = s.indexOf('<row ', p); if (a < 0) return s.slice(Math.max(p, s.length - 5));
        const b = s.indexOf('>', a); if (b < 0) return s.slice(a);
        if (s.charCodeAt(b - 1) === 47) { p = b + 1; continue; }
        const c = s.indexOf('</row>', b); if (c < 0) return s.slice(a);
        p = c + 6;
        if (nv !== -1 && nv < b) nv = s.indexOf('<v>', b); if (ni !== -1 && ni < b) ni = s.indexOf('<is>', b);
        if ((nv < 0 || nv >= c) && (ni < 0 || ni >= c)) continue;        // linha só com formatação
        if (onRow(linha(s, b + 1, c), ++n, ctl) === false) return null;
      }
    }, progresso ? pct => progresso(n, pct) : null);
    return n;
  }

  /* Guarda no navegador (IndexedDB) o que já foi lido: arquivo igual (nome, tamanho e data) não é lido de novo.
     Se o navegador não deixar guardar, tudo segue lendo os arquivos, como antes. */
  function guarda(banco) {
    let db = null; const usadas = new Set();
    const abreDb = () => db || (db = new Promise((ok, ko) => { const r = indexedDB.open(banco, 1); r.onupgradeneeded = () => r.result.createObjectStore('leituras'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); }));
    const pede = (q) => new Promise((ok, ko) => { q.onsuccess = () => ok(q.result); q.onerror = () => ko(q.error); });
    return {
      chave: (versao, f, resto) => [versao, f.name, f.size, f.lastModified, resto || ''].join('|'),
      usa: k => { usadas.add(k); },
      async le(k) { usadas.add(k); try { return await pede((await abreDb()).transaction('leituras').objectStore('leituras').get(k)); } catch (e) { return undefined; } },
      async grava(k, v) { usadas.add(k); try { await pede((await abreDb()).transaction('leituras', 'readwrite').objectStore('leituras').put(v, k)); } catch (e) { console.warn('leitura não guardada:', e); } },
      async limpa() { try { const s = (await abreDb()).transaction('leituras', 'readwrite').objectStore('leituras'); for (const k of await pede(s.getAllKeys())) if (!usadas.has(k)) s.delete(k); } catch (e) {} usadas.clear(); }
    };
  }

  /* Linhas guardadas por coluna: cada valor diferente uma vez só, e a posição dele em cada linha */
  function colunas(quais) {
    const cs = [...new Set(quais)].map(i => ({ i, ids: new Map(), pos: new Uint32Array(1024) })); let n = 0;
    return {
      poe(r) {
        for (const c of cs) {
          if (n === c.pos.length) { const m = new Uint32Array(n * 2); m.set(c.pos); c.pos = m; }
          const v = r[c.i]; let k = c.ids.get(v); if (k === undefined) c.ids.set(v, k = c.ids.size); c.pos[n] = k;
        }
        n++;
      },
      pronto: () => ({ n, cols: cs.map(c => ({ i: c.i, vals: [...c.ids.keys()], pos: c.pos.slice(0, n) })) })
    };
  }
  async function repete(g, onRow, desde) {                            // entrega as linhas guardadas, como se viessem do arquivo
    const r = []; let t0 = performance.now();
    for (let l = 0; l < g.n; l++) {
      for (const c of g.cols) r[c.i] = c.vals[c.pos[l]];
      if (onRow(r, desde + l + 1) === false) break;
      if ((l & 4095) === 4095 && performance.now() - t0 > 40) { await respira(); t0 = performance.now(); }
    }
    return desde + g.n;
  }
  raiz.LeitorPlanilha = { abre, linhas, decodeEnt, guarda, colunas, repete };
})(typeof self !== 'undefined' ? self : globalThis);
