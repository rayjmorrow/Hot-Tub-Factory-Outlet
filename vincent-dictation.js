(() => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  function attach(textarea) {
    if (textarea.dataset.vincentDictation) return;
    textarea.dataset.vincentDictation = 'ready';
    const wrap = document.createElement('div');
    wrap.className = 'vincent-dictation';
    wrap.style.cssText = 'display:grid;gap:5px;margin-top:5px';
    textarea.parentNode.insertBefore(wrap, textarea);
    wrap.appendChild(textarea);
    const control = document.createElement('div');
    control.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap';
    wrap.appendChild(control);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.setAttribute('aria-label', 'Dictate into this field');
    button.textContent = '🎙 Dictate';
    control.appendChild(button);
    const status = document.createElement('small');
    status.setAttribute('aria-live', 'polite');
    status.style.color = '#53606b';
    control.appendChild(status);
    if (!Recognition) {
      button.hidden = true;
      status.textContent = 'Use the microphone on the keyboard to dictate.';
      return;
    }
    let recognition = null, active = false, base = '';
    button.addEventListener('click', () => {
      if (active) { recognition?.stop(); return; }
      try {
        recognition = new Recognition();
        recognition.lang = 'en-US';
        recognition.continuous = true;
        recognition.interimResults = true;
        base = textarea.value.trim() ? textarea.value.trim() + ' ' : '';
        active = true;
        button.textContent = '■ Stop dictation';
        button.setAttribute('aria-pressed', 'true');
        status.textContent = 'Listening… words appear here as you speak.';
        recognition.onresult = event => {
          let transcript = '';
          for (let i = 0; i < event.results.length; i++) transcript += event.results[i][0].transcript;
          textarea.value = base + transcript;
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
        };
        recognition.onerror = event => {
          status.textContent = event.error === 'not-allowed' ? 'Microphone permission was denied.' : 'Dictation paused. Tap Dictate to try again.';
        };
        recognition.onend = () => {
          active = false;
          button.textContent = '🎙 Dictate';
          button.setAttribute('aria-pressed', 'false');
          if (status.textContent === 'Listening… words appear here as you speak.') status.textContent = 'Transcript is editable. Tap Dictate to continue.';
        };
        recognition.start();
      } catch (_) {
        active = false;
        button.textContent = '🎙 Dictate';
        button.setAttribute('aria-pressed', 'false');
        status.textContent = 'Could not start dictation. Use the keyboard microphone instead.';
      }
    });
  }
  function scan() { document.querySelectorAll('textarea').forEach(attach); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan, { once: true }); else scan();
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
})();