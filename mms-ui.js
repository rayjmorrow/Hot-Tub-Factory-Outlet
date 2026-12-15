// Authenticated images stay local to the current conversation.
const mms = (() => {
  const url = (d, id) => '/mms/' + d + '/' + encodeURIComponent(id);
  function compose(input, button, status, d, id) {
    const root = document.createElement('div'),
      picker = document.createElement('input'),
      add = document.createElement('button'),
      strip = document.createElement('div');
    input.before(root);
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.multiple = true;
    picker.hidden = true;
    picker.style.display = 'none';
    add.type = 'button';
    add.textContent = '📎 Photos';
    add.className = 'secondary btn';
    add.onclick = () => picker.click();
    root.append(picker, add, strip);
    const photos = [];
    let busy = false;
    function render() {
      strip.replaceChildren();
      photos.forEach((src, i) => {
        const item = document.createElement('button'),
          img = new Image();
        item.type = 'button';
        item.title = 'Remove photo ' + (i + 1);
        img.width = 60;
        img.src = src;
        item.append(img, ' ×');
        item.onclick = () => {
          if (!busy) {
            photos.splice(i, 1);
            render();
          }
        };
        strip.append(item);
      });
    }
    picker.onchange = async () => {
      const files = [...picker.files];
      picker.value = '';
      if (busy || !files.length) return;
      if (files.length + photos.length > 4) {
        status.textContent = 'Send up to four photos at once.';
        return;
      }
      busy = button.disabled = add.disabled = true;
      status.textContent = 'Preparing photos…';
      try {
        for (const file of files) {
          if (
            !/^image\/(jpeg|png|gif|webp|heic|heif|avif)$/i.test(file.type) ||
            file.size > 20000000
          )
            throw Error('Choose a photo under 20 MB.');
          const img = await createImageBitmap(file);
          try {
            const canvas = document.createElement('canvas');
            let src;
            for (let edge = 1600; edge >= 400; edge = Math.floor(edge * 0.8)) {
              const ratio = Math.min(1, edge / Math.max(img.width, img.height));
              canvas.width = Math.max(1, Math.round(img.width * ratio));
              canvas.height = Math.max(1, Math.round(img.height * ratio));
              const ctx = canvas.getContext('2d');
              ctx.fillStyle = 'white';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              src = canvas.toDataURL('image/jpeg', 0.8);
              if (src.length < 250000) break;
            }
            if (src.length >= 250000) throw Error('Choose a smaller photo.');
            photos.push(src);
            render();
          } finally {
            img.close();
          }
        }
        status.textContent = 'Ready to send · ' + photos.length + ' photo(s)';
      } catch (e) {
        status.textContent =
          e.name === 'Error'
            ? e.message
            : 'Cannot read this photo. Try JPEG or PNG.';
      } finally {
        busy = button.disabled = add.disabled = false;
      }
    };
    return {
      photos,
      root,
      async send(body) {
        if (busy) throw Error('Please wait for the current upload.');
        busy = add.disabled = button.disabled = true;
        try {
          const reply = await api(url(d, id), {
            method: 'POST',
            body: JSON.stringify({ body, photos }),
          });
          photos.length = 0;
          render();
          return reply.status;
        } finally {
          busy = add.disabled = button.disabled = false;
        }
      },
    };
  }
  async function read(path) {
    const r = await fetch(API + path, {
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store',
    });
    if (
      !r.ok ||
      !/^image\/(jpeg|png|webp|gif)$/.test(r.headers.get('content-type'))
    )
      throw Error();
    return r.blob();
  }
  async function show(holder, path) {
    try {
      const blob = await read(path),
        src = URL.createObjectURL(blob),
        dialog = document.createElement('dialog'),
        img = new Image(),
        link = document.createElement('a'),
        close = document.createElement('button');
      if (!holder.isConnected) {
        URL.revokeObjectURL(src);
        return;
      }
      img.src = src;
      img.style = 'display:block;max-width:85vw;height:auto';
      link.download = 'photo.' + blob.type.split('/')[1];
      link.href = src;
      link.textContent = 'Download original';
      close.type = 'button';
      close.textContent = 'Close';
      close.onclick = () => dialog.close();
      dialog.append(close, ' ', link, img);
      dialog.onclose = () => {
        URL.revokeObjectURL(src);
        dialog.remove();
      };
      dialog.dataset.mms = '';
      document.body.append(dialog);
      dialog.showModal();
    } catch {
      holder.append(' Original unavailable.');
    }
  }
  async function paint(box, d, id, orders = []) {
    if (!id) return;
    const base = url(d, id),
      nodes = [...box.querySelectorAll('[data-mms-message]')];
    try {
      const files = await api(base);
      for (const node of nodes) {
        if (!node.isConnected) return;
        const matches = files.filter(
          (f) => String(f.message) === node.dataset.mmsMessage,
        );
        if (!matches.length) continue;
        node.replaceChildren();
        if (['failed', 'undelivered'].includes(matches[0].status)) {
          const warning = document.createElement('p');
          warning.textContent =
            'Photo delivery failed. Check the number, opt-out status and carrier restrictions before retrying.';
          node.append(warning);
        }
        for (const f of matches) {
          const path = base + '/' + f.id,
            btn = document.createElement('button'),
            img = new Image();
          btn.type = 'button';
          btn.title = 'View or download photo';
          btn.className = 'secondary btn';
          btn.onclick = () => show(node, path);
          img.alt = 'View photo';
          img.style = 'width:140px;max-width:100%;height:auto';
          btn.append(img);
          node.append(btn);
          try {
            const src = URL.createObjectURL(await read(path + '?thumb=1'));
            try {
              img.src = src;
              await img.decode();
            } finally {
              URL.revokeObjectURL(src);
            }
          } catch {
            btn.textContent = 'Open original photo';
          }
          if (orders.length) {
            const select = document.createElement('select');
            select.add(new Option('Link to work order…', ''));
            for (const w of orders)
              select.add(
                new Option(
                  w.work_order_number,
                  w.id,
                  false,
                  String(f.work_order) === String(w.id),
                ),
              );
            select.onchange = async () => {
              if (!select.value) return;
              try {
                await api(path + '/order', {
                  method: 'POST',
                  body: JSON.stringify({ order: select.value }),
                });
                f.work_order = select.value;
                select.title = 'Work order linked';
              } catch (e) {
                select.value = f.work_order || '';
                alert(e.message);
              }
            };
            node.append(select);
          }
        }
      }
    } catch {
      if (nodes[0]?.isConnected) nodes[0].append(' Unable to load photos.');
    }
  }
  function clear() {
    document.querySelectorAll('dialog[data-mms]').forEach((x) => x.close());
    document
      .querySelectorAll('[data-mms-message]')
      .forEach((n) => n.replaceChildren());
  }
  return { compose, paint, clear };
})();
