(() => {
  const root = '/crm/v1/payments/',
    money = (n) => (Number(n) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const style = document.createElement('style');
  style.textContent = `.ht-pay{background:#0562ca!important;color:#fff!important;font-weight:700!important;border:none!important;padding:12px 16px;border-radius:9px;cursor:pointer}
dialog.ht-ledger{margin:auto;width:min(650px,96vw);max-height:94dvh;box-sizing:border-box;padding:24px;background:white;color:#15334b;font:15px/1.45 system-ui;border-radius:18px;border:none;box-shadow:0 16px 70px #1235}
.ht-ledger::backdrop{background:#0925419c}.ht-ledger h2{font:bold 24px system-ui;margin:6px 0}.ht-ledger small{display:block;color:#526f83;font:14px/1.5 system-ui}
.ht-ledger button,.ht-ledger input,.ht-ledger select{box-sizing:border-box;border:1px solid #bfd0df;border-radius:9px;padding:10px;background:white;color:inherit;max-width:100%;min-width:0;font:inherit}
.ht-ledger button,.ht-ledger summary{cursor:pointer;font-weight:600}.ht-ledger button:hover{background:#eef6ff}
.ht-ledger label{display:grid;gap:5px;font-weight:600;margin:10px 0}.ht-ledger [hidden]{display:none!important}
.ht-ledger .sums{display:flex;gap:14px;flex-wrap:wrap;background:#eff6fc;border-radius:12px;padding:16px;margin:18px 0}.ht-ledger .sums b{flex:auto;font-size:20px}.ht-ledger .sums b:last-child{color:#075fc2}
.ht-ledger .choice{display:block;text-align:left;padding:13px 16px;margin:9px 0;width:100%}.ht-ledger .choice:after{content:'›';float:right;font-size:20px;margin-top:-34px}.ht-ledger summary,.ht-ledger article{border-top:1px solid #dce6ef;padding:12px 0}.ht-ledger p{overflow-wrap:anywhere}.ht-ledger [role=status]:not(:empty){background:#fff2cc;padding:12px;margin:10px 0}`;
  document.head.append(style);
  function modal() {
    const d = document.createElement('dialog');
    d.className = 'ht-ledger';
    document.body.append(d);
    d.addEventListener('close', () => d.remove());
    d.showModal();
    return d;
  }
  window.htPayment = async (scope, api, refresh) => {
    const d = modal(),
      g = (s) => d.querySelector(s),
      path = root + scope;
    let busy = false,
      changed = false;
    d.oncancel = (e) => {
      if (busy) e.preventDefault();
    };
    d.onclose = () => {
      if (changed) refresh?.();
    };
    async function load(msg = '') {
      const a = await api(path);
      if (!d.open) return;
      const choices = [
        ['process', 'Process Payment', 'Enter a card securely on Authorize.Net'],
        ['request', 'Send Payment Request', 'Text or email a private payment link'],
        ['record', 'Record Existing Payment', 'Already paid, cash, check or transfer'],
      ];
      if (a.reviewPrior && a.manager)
        choices.push(['attest', 'Confirm Prior Card Payment', 'Manager confirms it was processed · no new charge']);
      d.innerHTML = `<button style="float:right" aria-label="Close" id="close">✕</button><small>MAKE / RECORD PAYMENT</small><h2>${h(a.name)}</h2><small>Invoice ${h(a.number)} · ${h({ wexford_sales: 'Wexford Sales', monroeville_sales: 'Monroeville Sales', online_sales: 'Online Sales' }[a.department] || 'Confirm sales department')}</small>
 <div class="sums">${[
   ['Purchase total', a.total],
   ['Previous payments', a.paid],
   ['Outstanding balance', a.balance],
 ]
   .map(([k, v]) => `<b><small>${k}</small>${money(v)}</b>`)
   .join('')}</div>
 <div role="status"></div>
 ${a.reviewPrior ? `<p>${a.manager ? 'Legacy payment review · Managers can confirm the already-processed card payment below. No new charge will be made.' : 'Read-only review · a manager must reconcile this prior payment before scheduling.'}</p>` : ''}
 ${a.financingReview ? `<p>Financing submitted · provider unverified. Original lender ${h(a.originalLender || 'unknown')}. No funding posted.</p>` : ''}
 ${a.reserved ? `<p>Outstanding financing ${money(a.reserved)} · excluded from collection</p>` : ''}
 ${a.hold ? '<p>Unverified card payment · collection paused for reconciliation.</p>' + (a.manager ? '<button id="recheck">Recheck transaction</button>' : '') : ''}
 ${a.open ? '<p>Pending or uncertain checkout. Verify before retrying.</p><button id="verify">Verify payment</button>' : ''}
 <div ${a.open ? 'hidden' : ''}><label>Payment amount ($)<input id="amount" type="number" min=".01" step=".01" value="${(Math.max(0, a.balance - a.reserved) / 100).toFixed(2)}"></label>
 ${a.department === 'unassigned' ? '<label>Sales department<select id="dept"><option value="">Confirm department</option><option value="monroeville_sales">Monroeville</option><option value="wexford_sales">Wexford</option><option value="online_sales">Online</option></select></label>' : ''}</div>
 <div id="choices">${
   !a.hold && !a.open && a.balance > a.reserved
     ? choices
         .filter((c) => !a.reviewPrior || c[0] === 'attest')
         .map(
           ([action, title, hint]) =>
             `<button class="choice" data-action="${action}">${title}<small>${hint}</small></button>`,
         )
         .join('')
     : ''
 }
 ${a.manager && !a.reviewPrior ? '<details><summary>Management</summary><button data-action="finance">Financing & funding</button> <button id="report">Reconciliation report</button></details>' : ''}</div>
 <section hidden></section>
 <details><summary>Payment history & receipts</summary>
 ${a.events
   .map(
     (
       e,
     ) => `<article><b>${h(e.kind)} · ${money(e.cents)}</b> ${h(e.method)}<small>${h(e.occurred)} · ${h(e.reference)} · ${h(e.verification)} · ${h(e.settlement)}</small>
 ${
   e.receipt
     ? `<p>${h(e.receipt)}</p>${a.manager && e.method === 'Card — paid externally' ? `<button data-lookup="${e.id}">Check settlement</button>` : ''}
 ${a.manager && e.kind !== 'funded' && scope[0] === 'o' ? `<button data-correct="${e.id}">Record correction</button>` : ''}
 <button data-send="${e.id}">Resend receipt</button> ${a.manager && !a.events.some((x) => x.kind === 'bank reconciled' && x.parent === e.id) ? `<button data-bank="${e.id}">Match bank deposit</button>` : ''}`
     : ''
 }</article>`,
   )
   .join('')}
 ${a.prior
   .slice(0, Math.max(0, a.prior.length - a.events.filter((e) => e.receipt).length))
   .map((p) => `<p>${h(p.date)} · ${h(p.method)} · ${money(p.amount)}</p>`)
   .join('')}
 ${!a.prior.length && a.paid > a.events.reduce((s, e) => s + (e.receipt ? Number(e.cents) : 0), 0) ? '<p>Includes previously recorded funds. See original order history.</p>' : ''}</details>`;
      const status = g('[role=status]'),
        section = g('section'),
        amount = g('#amount'),
        value = () => Math.round(amount.valueAsNumber * 100);
      status.textContent = msg;
      g('#close').onclick = () => d.close();
      if (g('#recheck')) g('#recheck').onclick = () => submit({ action: 'recheck', parent: a.hold });
      d.querySelectorAll('[data-lookup]').forEach(
        (b) => (b.onclick = () => submit({ action: 'settlement', parent: b.dataset.lookup })),
      );
      d.querySelectorAll('[data-correct]').forEach(
        (b) =>
          (b.onclick = () =>
            choose(
              'correction',
              a.events.find((e) => String(e.id) === b.dataset.correct),
            )),
      );
      if (g('#verify')) g('#verify').onclick = () => submit({ action: 'check' });
      if (g('#report'))
        g('#report').onclick = () => report(api).catch((e) => (status.textContent = e.message));
      async function submit(b) {
        if (busy) return;
        let tab;
        if (b.action === 'process') {
          tab = window.open('about:blank', '_blank');
          if (!tab) {
            status.textContent = 'Allow the secure checkout window first.';
            return;
          }
          tab.opener = null;
        }
        busy = true;
        d.inert = true;
        changed = true;
        status.textContent = 'Checking payment history…';
        try {
          const r = await api(path, {
            method: 'POST',
            body: JSON.stringify({
              ...b,
              confirmed: true,
              request: crypto.randomUUID(),
              version: a.version,
              balance: a.balance,
              department: g('#dept')?.value,
            }),
          });
          if (tab) tab.location.replace(r.url);
          await load(r.message);
          if (tab) {
            const timer = setInterval(() => {
              if (!d.open || tab.closed) {
                clearInterval(timer);
                if (d.open)
                  load('Check the result before another attempt.').catch(
                    (e) => (status.textContent = e.message),
                  );
              }
            }, 1500);
          }
        } catch (e) {
          tab?.close();
          status.textContent = e.message + ' Refresh history before retrying.';
          section.hidden = true;
          g('#choices').hidden = true;
        } finally {
          busy = false;
          d.inert = false;
        }
      }
      function choose(action, parent) {
        const correction = action === 'correction',
          fin = action === 'finance',
          send = ['request', 'receipt'].includes(action),
          record = action === 'record',
          attest = action === 'attest',
          bank = action === 'bank reconciled';
        const prev = a.events.find((e) => ['approved', 'submitted', 'funded'].includes(e.kind));
        if (correction) amount.value = '';
        if (attest) amount.value = (a.balance / 100).toFixed(2);
        if (bank) amount.value = (Number(parent.details.expected ?? parent.cents) / 100).toFixed(2);
        if (fin && prev) amount.value = (Number(prev.cents) / 100).toFixed(2);
        g('#choices').hidden = true;
        section.hidden = false;
        section.innerHTML = `<button id="back">‹ Back</button> <b>${h(choices.find((c) => c[0] === action)?.[1] || action)}</b>
  ${action === 'process' ? '<p>Sales merchant · Confirm the amount to open Authorize.Net. Enter card details only there.</p>' : ''}
  ${send ? `<label>Send by<select id="channel"><option value="email">Email</option><option value="sms">Text</option><option value="both">Both</option></select></label><small>${h(a.email)} · ${h(a.phone)}</small><p id="preview"></p>` : ''}
  ${record ? `<p>This records an existing payment and never charges a card.</p><label>Method<select id="method"><option value="Card — paid externally">Previously processed credit card · Sales</option><option>Cash</option><option>Check</option><option>Bank transfer</option>${a.manager ? '<option>Other</option>' : ''}</select></label><label hidden id="photo">Check photo (JPEG)<input type="file" accept="image/jpeg"></label>` : ''}
  ${attest ? '<p><strong>Manager confirmation:</strong> records the full remaining balance as already received by credit card. No card is charged. Processor details can be reconciled later.</p><label><span><input type="checkbox" id="attestConfirm"> I confirm the card payment was already processed and received.</span></label>' : ''}
  ${fin ? `<p>Signed lender ${h(a.originalLender || 'not recorded')} · Current stage ${h(prev?.kind || 'none')}</p><label>Stage<select id="stage"><option value="approved">Approved</option><option value="submitted">Submitted for funding</option><option value="funded">Funded</option></select></label><label>Verified provider<input id="provider" value="${h(prev?.details.provider)}"></label><label><span><input type="checkbox" id="paperwork"> Financing agreements completed and verified</span></label><label>Fees ($)<input type="number" id="fees" step=".01" value="${(prev?.details.fees || 0) / 100}"></label><p>Enter gross financing above. Only funding credits the order.</p>` : ''}
  ${correction ? '<p>Enter an already completed external correction. This reduces recorded funds. No money will be sent.</p><label>Correction<select id="stage"><option value="refund">Refund</option><option value="reversal">Reversal</option><option value="adjustment">Downward adjustment</option></select></label>' : ''}
 ${record || fin || correction || bank || attest ? `<label>${attest ? 'Payment date (leave blank if unknown)' : 'Actual date'}<input type="date" id="date"></label><label>Notes · no card details<input maxlength="240" id="notes" autocomplete="off" value="${attest ? 'Owner confirmed previously processed card payment; no new charge.' : ''}"></label>` : ''}
  ${record || fin || bank || correction || attest ? `<label>${attest ? 'Transaction reference (optional)' : bank ? 'Manual bank deposit reference · enter actual net amount above' : 'Transaction reference or check number'}<input id="ref" maxlength="60" autocomplete="off"></label>` : ''}
  <button class="ht-pay" id="go">${send ? 'Review & send' : action === 'process' ? 'Continue to Authorize.Net' : bank ? 'Confirm manual match' : attest ? 'Confirm already paid · no charge' : 'Review & record'}</button>`;
        if (a.reviewPrior && !attest) {
          section.querySelectorAll('input,select,#go').forEach((x) => (x.disabled = true));
          amount.disabled = true;
          g('#go').textContent = 'Read-only verification';
        }
        g('#back').onclick = () => load().catch((e) => (status.textContent = e.message));
        if (fin) g('#stage').value = { approved: 'submitted', submitted: 'funded' }[prev?.kind] || 'approved';
        if (record)
          g('#method').onchange = () =>
            (g('#photo').hidden = scope[0] !== 'd' || g('#method').value !== 'Check');
        amount.oninput = () => {
          if (send)
            g('#preview').textContent =
              parent?.receipt ||
              'HTFO invoice ' +
                a.number +
                ' • Pay ' +
                money(value()) +
                ' securely through Authorize.Net within 7 days. [private link]';
        };
        amount.oninput();
        g('#go').onclick = async () => {
          const file = g('#photo input')?.files[0];
          const b = {
            action: g('#stage')?.value || action,
            parent: parent?.id,
            amount: value(),
            method: g('#method')?.value,
            reference: g('#ref')?.value,
            notes: g('#notes')?.value,
            date: g('#date')?.value,
            provider: g('#provider')?.value,
            paperwork: g('#paperwork')?.checked,
            fees: Math.round(Number(g('#fees')?.value || 0) * 100),
            channel: g('#channel')?.value,
          };
          if (attest && !g('#attestConfirm')?.checked) {
            status.textContent = 'Check the confirmation box to record the payment. No charge will be made.';
            return;
          }
          if (action !== 'receipt' && (!amount.checkValidity() || !b.amount)) {
            status.textContent = 'Enter a positive amount in dollars.';
            return;
          }
          if (file)
            b.image = await new Promise((resolve) => {
              const r = new FileReader();
              r.onload = () => resolve(r.result);
              r.readAsDataURL(file);
            });
          if (
            confirm(
              (send
                ? 'Send via ' + b.channel
                : b.action === 'record'
                  ? 'Record without charging'
                  : b.action) +
                ' · ' +
                money(action === 'receipt' ? parent.cents : b.amount) +
                ' · ' +
                a.name +
                '?',
            )
          )
            submit(b);
        };
      }
      d.querySelectorAll('[data-action]').forEach((b) => (b.onclick = () => choose(b.dataset.action)));
      d.querySelectorAll('[data-send],[data-bank]').forEach(
        (b) =>
          (b.onclick = () =>
            choose(
              b.dataset.send ? 'receipt' : 'bank reconciled',
              a.events.find((e) => String(e.id) === (b.dataset.send || b.dataset.bank)),
            )),
      );
    }
    try {
      await load();
    } catch (e) {
      d.close();
      alert(e.message);
    }
  };

  async function report(api) {
    const { events, balances, pending, unmatched, financingReview } = await api(root + 'report'),
      d = modal();
    d.innerHTML =
      '<button style="float:right">Close</button><h2>Sales reconciliation</h2><p>Manual bank matching · new ledger activity</p>';
    d.querySelector('button').onclick = () => d.close();
    const group = (title, rows) => {
      const el = document.createElement('details'),
        s = document.createElement('summary');
      s.textContent = title + ' (' + rows.length + ')';
      el.append(s);
      for (const row of rows) {
        const p = document.createElement('p');
        p.textContent = row;
        el.append(p);
      }
      d.append(el);
    };
    const row = (e) =>
      [
        e.day,
        e.order_id ? 'Order ' + e.order_id : 'Agreement ' + e.draft_id,
        e.kind,
        e.method,
        money(e.cents),
        e.reference,
        e.username,
        e.settlement,
      ].join(' · ');
    const funds = events.filter((e) => ['received', 'funded', 'verified'].includes(e.kind)),
      days = {};
    for (const e of funds) days[e.day] = (days[e.day] || 0) + Number(e.cents);
    group(
      'Daily receipts',
      Object.entries(days)
        .sort()
        .reverse()
        .map(([k, v]) => k + ' · ' + money(v)),
    );
    group(
      'Outstanding balances',
      balances.filter((b) => b.due > 0).map((b) => b.invoice + ' · ' + money(b.due)),
    );
    group(
      'Delivery exceptions',
      balances.filter((b) => b.exception).map((b) => b.invoice + ' · ' + b.exception),
    );
    group('Pending deposits', funds.filter((e) => !e.deposited).map(row));
    group(
      'Unverified payments',
      events
        .filter(
          (e) => e.kind === 'unverified' && !events.some((x) => x.kind === 'verified' && x.parent === e.id),
        )
        .map(row),
    );
    group(
      'Refunds, reversals & adjustments',
      events.filter((e) => ['refund', 'reversal', 'adjustment'].includes(e.kind)).map(row),
    );
    group(
      'Deposit discrepancies',
      events
        .filter((e) => e.kind === 'discrepancy')
        .map((e) => row(e) + ' · expected ' + money(e.details.expected)),
    );
    group(
      'Submitted financing · provider unverified',
      financingReview.map(
        (e) =>
          e.order_number +
          ' · ' +
          money(Math.round(Number(e.due) * 100)) +
          ' · signed lender ' +
          (e.original_lender || 'unknown'),
      ),
    );
    group(
      'Outstanding financing',
      events
        .filter(
          (e) =>
            ['approved', 'submitted'].includes(e.kind) &&
            !events.some(
              (x) =>
                x.order_id === e.order_id &&
                x.draft_id === e.draft_id &&
                Number(x.id) > Number(e.id) &&
                ['submitted', 'funded'].includes(x.kind),
            ),
        )
        .map(row),
    );
    if (unmatched === null) {
      const p = document.createElement('p');
      p.textContent = 'Merchant report unavailable. Check Authorize.Net manually.';
      d.append(p);
    } else
      group(
        'Unmatched merchant transactions · current unsettled agreements only',
        unmatched.map((t) => [t.invoice, t.reference, t.status, money(t.cents)].join(' · ')),
      );
    group(
      'Unresolved gateway checkouts',
      pending.map((p) => p.invoice + ' · ' + money(p.amount)),
    );
    group(
      'Financing history & fees',
      events
        .filter((e) => e.details.provider)
        .map(
          (e) =>
            row(e) +
            ' · ' +
            e.details.provider +
            ' · fees ' +
            money(e.details.fees) +
            ' · expected ' +
            money(e.details.expected),
        ),
    );
    group('All events', events.map(row));
  }
})();
