#!/usr/bin/env python3
"""Assembla l'artefatto HTML unico (UI + server simulato + archivio) da src/ e dev/artifact/.
Uso: python3 dev/build_artifact.py OUTPUT.html"""
import re, sys, pathlib

root = pathlib.Path(__file__).resolve().parent.parent
src, art = root / 'src', root / 'dev' / 'artifact'
out = pathlib.Path(sys.argv[1])
rd = lambda p: p.read_text(encoding='utf8')

def must_replace(text, old, new, label):
    if old not in text:
        raise SystemExit('Patch non applicata: ' + label)
    return text.replace(old, new, 1)

# --- codice server (stesso ordine dei test) ---
gs = '\n'.join(rd(src / (n + '.gs')) for n in ['Core', 'Schema', 'Db', 'Logic', 'Bulk', 'Plan', 'Timer', 'Setup', 'ImportExport', 'Api'])
assert '</script' not in gs

# --- stili ---
styles = rd(src / 'Styles.html')
styles = styles.replace('</style>', '''
/* adattamenti artefatto: gutter e safe-area */
.top { top: env(safe-area-inset-top, 0px); padding-top: 10px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
main { padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
.nav { padding-left: env(safe-area-inset-left, 0px); padding-right: env(safe-area-inset-right, 0px); }
.save-state { font-size: .74rem; color: var(--muted); display: inline-flex; align-items: center; gap: 6px; max-width: 46vw; }
.save-state::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); flex: none; }
.save-state[data-state="ok"]::before { background: #16a34a; } .save-state[data-state="saving"]::before { background: #d97706; }
.save-state[data-state="error"]::before, .save-state[data-state="warn"]::before { background: #dc2626; }
@media (max-width: 520px) { .save-state { font-size: 0; gap: 0; } }
</style>''')

# --- struttura ---
index = rd(src / 'Index.html')
body = re.search(r'<body>(.*)</body>', index, re.S).group(1)
body = re.sub(r"\s*<\?!= include\('\w+'\) \?>", '', body)
body = must_replace(body, '<button class="timer-chip"', '<span class="save-state" id="saveState" role="status">Avvio…</span>\n    <button class="timer-chip"', 'stato salvataggio')

# --- script client con patch per l'artefatto ---
def script(name):
    t = rd(src / (name + '.html'))
    return re.search(r'<script>(.*)</script>', t, re.S).group(1)
app, va, vb, vc, bulk, plan, boot = (script(n) for n in ['App', 'ViewsA', 'ViewsB', 'ViewsC', 'Bulk', 'PlanViews', 'Boot'])

vc = must_replace(vc, "Il database è il Google Sheet <b>' + esc((S.boot.ss_url || '').replace(/^.*\\/d\\//, '').slice(0, 10)) + '…</b> nel tuo Drive. Questo comando", "In questa versione di prova i dati sono salvati nell\\'archivio privato dell\\'artefatto (non su Google Sheets). Questo comando", 'testo database')
vc = must_replace(vc, """<div id="iSetupOut" style="margin-top:10px"></div></div>' +""", """<div id="iSetupOut" style="margin-top:10px"></div></div>' +
    '<div class="card"><h2>Dati di esempio</h2><p class="small">Per provare l\\'app senza digitare nulla puoi caricare qualche cliente, servizio, attività, compenso e spesa di esempio. È facoltativo: tutti i nomi finiscono con «(esempio)» e si eliminano uno per uno dalle rispettive sezioni.</p><button class="btn" id="iDemo">Carica dati di esempio</button></div>' +""", 'card demo')
vc = must_replace(vc, """<button class="btn" id="bkDrive">Salva su Drive</button>""", "", 'btn drive')
vc = must_replace(vc, "$('#bkDrive', v).onclick = (e) =>", "const _unused = (e) =>", 'handler drive')
vc = must_replace(vc, """<div class="form" style="margin-top:10px">' + fCheck('expDrive', 'Salva su Drive (nella cartella del database) invece di scaricare', false, { cls: 'full' }) + '</div></div>' +""", "</div>' +", 'checkbox drive')
vc = must_replace(vc, "$('[name=\"expDrive\"]', v).checked", "false", 'expDrive flag')
vc = must_replace(vc, "Conserva i backup in una cartella Drive (consigliato: «Salva su Drive» li mette accanto al database).", "Conserva i backup in una cartella Drive.", 'testo backup')
vc = must_replace(vc, " Se il download non parte, usa «Salva su Drive».", " Conferma il salvataggio quando richiesto.", 'testo download')
# tema gestito dal visualizzatore
vc = must_replace(vc, """    '<div class="card"><h2>Aspetto</h2>' + fSelect('theme', 'Tema', [['auto', 'Come il dispositivo'], ['light', 'Chiaro'], ['dark', 'Scuro']], theme) + '</div>';""", "    '';", 'card tema')
vc = must_replace(vc, """  $('[name="theme"]', v).onchange = (e) => { applyTheme(e.target.value); try { localStorage.setItem('ft-theme', e.target.value); } catch (err) { /* ignora */ } };\n""", "", 'handler tema')
boot = must_replace(boot, "  try { applyTheme(localStorage.getItem('ft-theme') || 'auto'); } catch (e) { /* storage non disponibile */ }\n", "", 'boot tema')
boot = must_replace(boot, "      render();\n    } catch (e) { showError(e.message); }", "      render();\n      if (window.afterBoot) window.afterBoot();\n    } catch (e) { showError(e.message); }", 'afterBoot')
boot = must_replace(boot, "Il database Google Sheet non è ancora pronto o manca qualche foglio/colonna.", "Il database non è ancora pronto o manca qualche foglio/colonna.", 'testo boot')
boot = must_replace(boot, "Apri il foglio database</a></p>", "</a></p>", 'link foglio') if False else boot

runtime, shim, over = rd(art / 'runtime.js'), rd(art / 'shim.js'), rd(art / 'overrides.js')

html = f'''<title>Freelance Tracker</title>
<meta name="claude:viewport-fit-sides" content="cover">
{styles}
{body}
<script type="text/plain" id="gs-src">{gs}</script>
<script>{runtime}</script>
<script>{shim}</script>
<script>{app}</script>
<script>{va}</script>
<script>{vb}</script>
<script>{vc}</script>
<script>{bulk}</script>
<script>{plan}</script>
<script>{over}</script>
<script>{boot}</script>
'''
out.write_text(html, encoding='utf8')
print('scritto', out, round(len(html) / 1024), 'KB')
