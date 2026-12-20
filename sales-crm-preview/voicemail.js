(() => {
  const dialog = document.createElement('dialog');
  dialog.id = 'voicePanel';
  dialog.innerHTML = `<style>
#voicePanel{width:min(560px,95vw);max-height:90dvh;overflow:auto;padding:20px;border:0;border-radius:16px;color:#143752}
#voicePanel::backdrop{background:#09233c99}
#voicePanel :is(input,select,audio){display:block;box-sizing:border-box;width:100%;margin:6px 0 12px}
#voicePanel summary{cursor:pointer;font-weight:bold;padding:12px 0}
#voicePanel button{margin:4px 3px 4px 0;min-height:42px}
#voicePanel h2{margin:6px 0}#voicePanel p{line-height:1.45}
#voicePanel output{display:block;color:#87480c;padding:8px 0}
#voicePanel article{padding:10px 0;border-top:1px solid #dde6ee;overflow-wrap:anywhere}
</style>
<button class="btn secondary" style="float:right" data-id="close">Close</button>
<h2>Ringless Voicemail</h2><p data-id="info"></p>
<details data-id="studio"><summary>Record or upload a message</summary>
<p>Over 5 seconds, up to 90 seconds. Include your business name and opt-out instructions.</p>
<button class="btn secondary" data-id="mic">Record</button>
<label>Or upload audio<input type="file" accept="audio/*" data-id="file"></label>
<audio controls data-id="sample"></audio>
<label>Recording name<input maxlength="80" data-id="name" placeholder="Showroom follow-up"></label>
<button class="btn primary" data-id="save">Save recording</button></details>
<label>Saved recording<select data-id="audio"></select></label><audio data-id="player" controls></audio>
<div data-id="selfBox" hidden><p>Steve’s phone only. No selected leads will be contacted. Immediate delivery only.</p>
<button class="btn primary" data-id="self">Review self-test</button></div>
<div data-id="campaignBox"><label>Send time · local time, leave blank for immediate delivery<input type="datetime-local" data-id="due"></label>
<button class="btn secondary" data-id="review">Check recipients & cost</button>
<p data-id="quote"></p><button class="btn primary" data-id="send" disabled>Confirm campaign</button></div>
<output role="status"></output>
<details data-id="permissions"><summary>Authorization records & opt-out</summary>
<button class="btn secondary" data-id="block">Opt this number out</button>
<div data-id="admin"><p>Saved authorizations are reused automatically. No new opt-in or repeat consent confirmation is needed for an already authorized number.</p>
<label>Current DNC clearance reference and date<input data-id="screen"></label>
<button class="btn secondary" data-id="refreshClearance">Refresh expired DNC checks only</button>
<details data-id="newAuthorization"><summary>Record a signed authorization not yet on file</summary>
<p>Use only signed permission covering HTFO prerecorded marketing calls and a current DNC check. This records the existing permission; it sends nothing.</p>
<label>Existing authorization reference (optional)<input data-id="evidence"></label>
<button class="btn secondary" data-id="clear">Record authorization & clearance</button></details></div></details>
<button class="btn secondary" data-id="verify">Check Twilio voice route</button>
<details><summary>Recent campaigns</summary><button class="btn secondary" data-id="refreshHistory">Refresh delivery status</button><div data-id="history"></div></details>`;
  document.body.append(dialog);
  const el = (id) => dialog.querySelector('[data-id="' + id + '"]');
  const status = (msg) => (dialog.querySelector('output').textContent = msg);
  const post = (path, data = {}) =>
    api('/crm/v1/voicemail/' + path, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  let targets, ids,
    lead,
    recorder,
    wav,
    quote,
    version = 0;
  function reset() {
    version++;
    quote = null;
    el('send').disabled = true;
    el('quote').textContent = '';
  }
  function action(id, fn) {
    el(id).onclick = async () => {
      const button = el(id);
      button.disabled = true;
      status('');
      try {
        await fn();
      } catch (e) {
        status(e.message);
      } finally {
        button.disabled = id === 'send' && !quote;
      }
    };
  }
  async function listen() {
    reset();
    const audio = el('audio').value;
    el('player').removeAttribute('src');
    if (!audio) return;
    const data = await post('listen', { audio });
    if (el('audio').value === audio)
      el('player').src = 'data:audio/wav;base64,' + data.data;
  }
  async function refresh(selected) {
    const d = await post('library');
    dialog.dataset.mode = d.mode;
    el('selfBox').hidden = !d.selfTest;
    el('campaignBox').hidden = Boolean(d.selfTest);
    el('info').textContent =
      ids.length +
      (lead ? ' selected' : selectedLeads.size ? ' checked within filters' : ' selected by filters') + ' · Caller ID ' +
      (d.caller || 'unavailable') +
      ' · Sending ' +
      d.mode;
    const canReview = d.canReview ?? d.admin;
    el('admin').hidden = !canReview;
    el('verify').hidden = !d.admin;
    el('permissions').hidden = !lead && (!canReview || !ids.length);
    if (!ids.length) el('info').textContent = 'No matching leads. Close this window and check your filters or selected rows. You can still save recordings.';
    if (d.selfTest) el('info').textContent = 'Self-test only · Caller ID ' + d.caller + ' · Customer campaigns off';
    el('audio').replaceChildren(
      new Option('Choose a recording', ''),
      ...d.recordings.map((a) => new Option(a.name, a.id)),
    );
    el('audio').value = selected || '';
    renderHistory(d.history);
    await listen();
  }
  function renderHistory(history) {
    el('history').replaceChildren(
      ...history.map((h) => {
        const item = document.createElement('article');
        item.textContent =
          new Date(h.due).toLocaleString() +
          ' · ' +
          h.name +
          ' · ' +
          h.total +
          ' ' +
          (h.detail || ({
            queued: 'queued · awaiting submission',
            sending: 'submitting · do not resend',
            submitted: 'accepted · awaiting delivery report',
            delivered: 'provider reported delivery',
            unknown: 'submission unconfirmed · check Slybroadcast before retrying',
            failed: 'delivery failed'
          })[h.status] || h.status) +
          ' · ' +
          h.id.slice(0, 8);
        if (h.status === 'queued') {
          const cancel = document.createElement('button');
          cancel.className = 'btn secondary';
          cancel.textContent = 'Cancel pending';
          cancel.onclick = async () => {
            if (!confirm('Cancel the remaining queued voicemails?')) return;
            try {
              const r = await post('cancel', { id: h.id });
              status(r.cancelled + ' cancelled.');
              await refresh(el('audio').value);
            } catch (e) {
              status(e.message);
            }
          };
          item.append(' ', cancel);
        }
        return item;
      }),
    );
  }
  action('refreshHistory', async () => {
    const d = await post('library');
    renderHistory(d.history);
    status('Delivery status updated.');
  });
  async function open(id) {
    lead = id;
    const matches = id ? [] : filtered();
    targets = matches.filter(l => !selectedLeads.size || selectedLeads.has(String(l.submission_id)))
      .map(l => ({id:l.submission_id, phone:l.phone}));
    el('review').disabled = !id && !targets.length;
    el('permissions').open = false;
    ids = id ? [id] : targets.map(t => t.id);
    el('block').hidden = !id;
    el('permissions').querySelector('summary').textContent = 'Authorization records & opt-out';
    el('newAuthorization').open = false;
    el('clear').textContent = id ? 'Record authorization & clearance' : 'Record existing authorizations for selected leads';
    reset();
    wav = null;
    for (const field of ['evidence', 'screen', 'name', 'file', 'due'])
      el(field).value = '';
    el('sample').removeAttribute('src');
    el('permissions').hidden = !id;
    el('admin').hidden = el('verify').hidden = true;
    el('info').textContent = 'Loading…';
    dialog.showModal();
    status('');
    try {
      await refresh();
    } catch (e) {
      status(e.message);
    }
  }
  document.getElementById('vmSingle').onclick = () => open(current);
  document.getElementById('vmBulk').onclick = (event) => {
    if (event.currentTarget.dataset.retry) return load();
    return open(null);
  };
  el('close').onclick = () => dialog.close();
  dialog.onclose = () => {
    reset();
    if (recorder?.state === 'recording') recorder.stop();
    for (const a of dialog.querySelectorAll('audio')) a.pause();
  };
  el('audio').onchange = () => listen().catch((e) => status(e.message));
  el('due').oninput = reset;
  action('verify', async () =>
    status(
      (await post('verify')).voice
        ? 'Twilio owns this voice-enabled number and has a route. Test a callback before use.'
        : 'Could not verify ownership and voice routing.',
    ),
  );
  action('refreshClearance', async () => {
    const screen = el('screen').value.trim();
    if (!ids.length || screen.length < 10)
      return status('Enter the current dated DNC clearance reference.');
    reset();
    const result = await post('refresh-clearance', {ids, screen});
    el('permissions').open = false;
    status(result.saved + ' expired DNC checks refreshed. Existing consent retained. No messages sent. Check recipients again to update the count.');
  });
  for (const op of ['block', 'clear'])
    action(op, async () => {
      if (!lead && op === 'clear') {
        const evidence = el('evidence').value.trim();
        const screen = el('screen').value.trim();
        if (!targets.length || screen.length < 10)
          return status('Select leads and enter the dated DNC reference (10 or more characters).');
        if (!confirm('I verified signed consent for HTFO prerecorded marketing calls and current DNC clearance for all ' + targets.length + ' selected leads. Save review without sending?')) return;
        reset();
        const result = await post('bulk-clearance', {targets, evidence, screen, attested:true, existingAuthorization:!evidence});
        status(result.saved + ' reviews saved · ' + result.skipped + ' skipped (unchanged, unavailable or opted out). No messages sent.');
        el('permissions').open = false;
        return;
      }
      if (
        !lead ||
        !confirm(
          op === 'block'
            ? 'Block this phone number for voicemail?'
            : 'I verified existing signed authorization for HTFO prerecorded marketing calls and current DNC clearance for this number. Save without sending?',
        )
      )
        return;
      reset();
      await post('permission', {
        lead,
        block: op === 'block',
        attested: op === 'clear',
        existingAuthorization: !el('evidence').value.trim(),
        evidence: el('evidence').value,
        screen: el('screen').value,
      });
      status(op === 'block' ? 'Number opted out.' : 'Review recorded.');
    });
  action('self', async () => {
    const audio = el('audio').value;
    if (!audio) return status('Choose your saved recording first.');
    const name = el('audio').selectedOptions[0].textContent;
    const r = await post('self-review', {audio});
    if (!dialog.open || audio !== el('audio').value) return;
    if (!confirm('Send “' + name + '” now to my own phone at ' + r.destination + '? I agree to receive this test voicemail.\n' +
      r.balance + ' available credits · Up to 1 credit ($' + r.price.toFixed(2) + '). No customer leads will be contacted.')) return;
    await post('self-send', {audio, confirmed:true, price:r.price, destination:r.destination});
    status('Self-test queued. Delivery is unconfirmed. Refresh the status below before trying again.');
    el('history').closest('details').open = true;
    await refresh(audio);
  });
  action('review', async () => {
    reset();
    const v = version,
      audio = el('audio').value;
    if (!audio || !ids.length)
      return status('Select a recording and at least one lead.');
    const due = el('due').value
      ? new Date(el('due').value).toISOString()
      : null;
    if (due && Date.parse(due) <= Date.now())
      return status('Choose a future time.');
    const r = await post('review', { ids, audio });
    if (v !== version) return;
    el('quote').textContent =
      r.count +
      ' eligible · ' +
      (ids.length - r.count) +
      ' excluded · ' +
      (r.balance ?? 'Unknown') +
      ' available credits · Up to ' +
      r.count +
      ' credits · ' +
      (r.price ? '$' + (r.price * r.count).toFixed(2) : 'Rate unavailable');
    const c = r.clearance;
    const clearanceSummary = c
      ? [c.recorded + ' selected records already authorized with current DNC clearance',
          c.stale ? c.stale + ' need only a DNC refresh' : '',
          c.missing ? c.missing + ' have no saved authorization for the current number' : '',
          c.optedOut ? c.optedOut + ' opted out' : ''].filter(Boolean).join(' · ')
      : '';
    if (!r.ready)
      return status(
        (dialog.dataset.mode === 'disabled'
          ? 'Preview only. Sending is switched off for this CRM.'
          : 'No campaign available for this selection or insufficient credits.') +
        (clearanceSummary ? ' ' + clearanceSummary + '.' : ''),
      );
    if (clearanceSummary) status(clearanceSummary + '. Eligible recipients are ready to send without reconfirming consent.');
    quote = { ids, audio, due, id: crypto.randomUUID(), ...r };
    el('send').disabled = false;
  });
  action('send', async () => {
    if (
      !quote ||
      !confirm(
        el('quote').textContent +
          '\nQueue ' +
          (quote.due ? new Date(quote.due).toLocaleString() : 'now') +
          '?',
      )
    )
      return;
    const request = quote;
    reset();
    const result = await post('send', request);
    status('Queued · ' + result.id);
    await refresh(request.audio);
  });
  // Convert browser recordings and uploads to mono 8 kHz PCM WAV.
  async function prepare(blob) {
    wav = null;
    el('sample').removeAttribute('src');
    if (!blob || blob.size > 25000000)
      throw Error('Choose an audio file under 25 MB.');
    const ctx = new OfflineAudioContext(1, 1, 8000);
    const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
    if (audio.duration <= 5 || audio.duration > 90)
      throw Error('Use more than 5 and up to 90 seconds.');
    const pcm = new DataView(new ArrayBuffer(44 + audio.length * 2));
    const str = (i, s) =>
      [...s].forEach((c, j) => pcm.setUint8(i + j, c.charCodeAt(0)));
    str(0, 'RIFF');
    str(8, 'WAVEfmt ');
    str(36, 'data');
    for (const [i, x] of [
      [4, pcm.byteLength - 8],
      [16, 16],
      [24, 8000],
      [28, 16000],
      [40, pcm.byteLength - 44],
    ])
      pcm.setUint32(i, x, true);
    for (const [i, x] of [
      [20, 1],
      [22, 1],
      [32, 2],
      [34, 16],
    ])
      pcm.setUint16(i, x, true);
    const tracks = Array.from({ length: audio.numberOfChannels }, (_, i) =>
      audio.getChannelData(i),
    );
    for (let i = 0; i < audio.length; i++) {
      const x = tracks.reduce((s, t) => s + t[i], 0) / tracks.length;
      pcm.setInt16(44 + i * 2, 32767 * Math.min(1, Math.max(-1, x)), true);
    }
    const reader = new FileReader();
    reader.onload = () => {
      el('sample').src = reader.result;
      wav = reader.result.split(',')[1];
      status('Preview ready.');
    };
    reader.readAsDataURL(new Blob([pcm], { type: 'audio/wav' }));
  }
  el('file').onchange = (e) =>
    prepare(e.target.files[0]).catch((e) => status(e.message));
  action('mic', async () => {
    if (recorder?.state === 'recording') return recorder.stop();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const stop = () => stream.getTracks().forEach((t) => t.stop());
    if (!dialog.open) return stop();
    try {
      const rec = (recorder = new MediaRecorder(stream)),
        chunks = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        stop();
        el('mic').textContent = 'Record';
        if (dialog.open)
          prepare(new Blob(chunks, { type: rec.mimeType })).catch((e) =>
            status(e.message),
          );
      };
      rec.start();
      wav = null;
      el('mic').textContent = 'Stop recording';
      setTimeout(() => {
        if (rec.state === 'recording') rec.stop();
      }, 89000);
    } catch (e) {
      stop();
      throw e;
    }
  });
  action('save', async () => {
    if (!wav || !el('name').value.trim())
      return status('Record or upload audio and give it a name.');
    const result = await post('save', { data: wav, name: el('name').value });
    await refresh(result.id);
    el('studio').open = false;
    status('Recording saved.');
  });
})();

