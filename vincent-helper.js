(() => {
  if (document.getElementById('vincentHelper')) return;
  const helper = document.createElement('aside');
  helper.id = 'vincentHelper';
  helper.className = 'vincent-helper';
  helper.setAttribute('aria-label', 'Vincent assistant shortcut');
  helper.innerHTML = `
    <section class="vincent-helper-panel" id="vincentHelperPanel" hidden aria-labelledby="vincentHelperTitle">
      <div class="vincent-helper-panel-head">
        <strong id="vincentHelperTitle">Vincent</strong>
        <button type="button" class="vincent-helper-close" aria-label="Close Vincent panel">×</button>
      </div>
      <p>Need help with a service or delivery task?</p>
      <a class="vincent-helper-open" href="https://vega-os.onrender.com/" target="_blank" rel="noopener noreferrer">Open Vincent in VEGA</a>
      <small>Choose a task there. Sign in if asked.</small>
    </section>
    <button type="button" class="vincent-helper-launch" aria-label="Ask Vincent for help" aria-expanded="false" aria-controls="vincentHelperPanel">
      <img src="/assets/vincent-helper.webp" alt="" width="62" height="82">
      <span class="vincent-helper-label">Need a hand?</span>
    </button>`;
  document.body.append(helper);
  const launch = helper.querySelector('.vincent-helper-launch');
  const panel = helper.querySelector('.vincent-helper-panel');
  const close = helper.querySelector('.vincent-helper-close');
  const setOpen = (open) => {
    panel.hidden = !open;
    launch.setAttribute('aria-expanded', String(open));
  };
  launch.addEventListener('click', () => setOpen(panel.hidden));
  close.addEventListener('click', () => { setOpen(false); launch.focus(); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) { setOpen(false); launch.focus(); }
  });
  // Keep the floating character out of the way while staff are entering field data.
  document.addEventListener('focusin', (event) => {
    if (event.target.matches('input, textarea, select')) helper.classList.add('vincent-helper-editing');
  });
  document.addEventListener('focusout', (event) => {
    if (event.target.matches('input, textarea, select')) {
      window.setTimeout(() => {
        if (!document.activeElement?.matches('input, textarea, select')) helper.classList.remove('vincent-helper-editing');
      }, 0);
    }
  });
})();
