// The workbench and Studio open in separate documents and share one preference.
const dark = matchMedia('(prefers-color-scheme: dark)');
const themeColor = document.querySelector('meta[name="theme-color"]');
const initialColor = themeColor?.content;
const panels = document.querySelectorAll('#breadboardPanel,#rfLinkPanel');

// The two isolated exercises mount asynchronously. Keep hardware artwork,
// cable colours and the board surface intact while styling their controls.
const experimentTheme = `
:host { background:var(--bg);color:var(--ink) }
p,.notice,.readouts span,.rf-heading p,.rf-cue,.rf-kind,.rf-part small,.rf-return,
label span,.rf-results p,.rf-note,.rf-readouts span,.rf-return-metrics,
.uhd-starter p,.uhd-plots figcaption { color:var(--muted) }
.eyebrow,.rf-advanced summary { color:var(--accent) }
.rf-bench,.rf-actions,.rf-results,.uhd-starter,.secondary {
  color:var(--ink);background:var(--panel);border-color:var(--bd)
}
.uhd-route {color:var(--ink)!important}
.rf-part,.rf-tag,.rf-readouts div,.uhd-meters div,.uhd-plots svg,.uhd-options,
.uhd-controls .uhd-secondary,select,input {
  color:var(--ink);background:var(--raised);border-color:var(--bd)
}
.rf-part.radio {background:var(--positive);border-color:var(--green-line)}
.rf-edit:hover {box-shadow:0 0 0 1px var(--accent);border-color:var(--accent)}
.rf-return,.rf-advanced {border-color:var(--bd)}
label,.rf-meter,.rf-return-metrics strong {color:var(--ink)}
.rf-error,.rf-readouts strong.bad {color:var(--bad)}
.rf-error {background:var(--negative)}
.rf-readouts strong.good {color:var(--good)}
.uhd-wave {stroke:var(--accent)}
.uhd-axis {stroke:var(--muted)}
.secondary:hover {background:var(--soft)}
`;
function updatePanel(host) {
  const shadow = host.shadowRoot;
  if (!shadow) return;
  let sheet = shadow.querySelector('style[data-theme]');
  if (document.documentElement.dataset.theme !== 'dark') {
    sheet?.remove();
  } else if (!sheet) {
    sheet = document.createElement('style');
    sheet.dataset.theme = 'dark';
    sheet.textContent = experimentTheme;
    shadow.append(sheet);
  }
}
function apply() {
  let mode = 'light';
  try {
    mode = localStorage.getItem('fluxbench.theme');
  } catch {}
  const isDark = mode === 'dark' || (mode === 'system' && dark.matches);
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  if (themeColor) themeColor.content = isDark ? '#1c202c' : initialColor;
  panels.forEach(updatePanel);
}
for (const panel of panels) {
  // Both panels publish their initial state after creating the shadow root.
  new MutationObserver(() => updatePanel(panel)).observe(panel, {
    attributeFilter: ['data-rf-ack', 'data-phase'],
  });
}
window.addEventListener('storage', (e) => {
  if (e.key === 'fluxbench.theme' || e.key === null) apply();
});
dark.addEventListener('change', apply);
apply();
