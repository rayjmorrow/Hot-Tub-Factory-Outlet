(async function () {
  'use strict';

  const brand = document.querySelector('#brand');
  const model = document.querySelector('#model');
  const year = document.querySelector('#year');
  const status = document.querySelector('#status');
  const results = document.querySelector('#results');
  const query = new URLSearchParams(location.search);

  function element(tag, label, attrs = {}) {
    const node = document.createElement(tag);
    node.textContent = label;
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    return node;
  }

  function fill(select, placeholder, values) {
    select.replaceChildren(element('option', placeholder, { value: '' }));
    for (const value of values) select.append(element('option', value, { value }));
    select.disabled = values.length === 0;
  }

  function productCard(product, fitment, purchase) {
    const card = element('article', '', { class: 'finder-product' });
    card.append(element('h2', product.name));
    const photo = element('p', 'Product photo unavailable.');
    if (product.photo?.approved === true && product.photo.src) {
      const img = element('img', '', { src: product.photo.src, alt: product.name });
      img.addEventListener('error', () => img.replaceWith(photo), { once: true });
      card.append(img);
    } else {
      card.append(photo);
    }
    if (product.photoReference) {
      card.append(element('a', 'View reference photo', { href: product.photoReference }));
    }
    const details = element('dl', '');
    for (const [label, value] of [
      ['Manufacturer part', fitment?.manufacturerPart || product.oemParts?.join(', ')],
      ['Replacement numbers', product.equivalents?.join(', ')],
      ['Cartridge size', product.dimensions],
      ['Filter area', product.areaSqFt && product.areaSqFt + ' sq ft'],
      ['Top end', product.top],
      ['Bottom end', product.bottom],
      ['Cartridges per spa', fitment?.quantity],
    ]) {
      details.append(element('dt', label), element('dd', value || 'Confirm with HTFO'));
    }
    card.append(details);
    if (fitment?.notes) card.append(element('p', fitment.notes));
    if (fitment?.source) card.append(element('a', 'View compatibility reference', { href: fitment.source }));
    if (!purchase) {
      const price = product.previewPrice;
      if (price?.currency === 'USD' && Number.isSafeInteger(price.cents) && price.cents > 0 && price.source) {
        const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(price.cents / 100);
        card.append(element('p', 'Preview price ' + amount + ' per cartridge'),
          element('a', 'View price source', { href: price.source }),
          element('p', 'Contact HTFO to confirm sourcing and fit.'));
      } else {
        card.append(element('p', 'Contact HTFO to confirm ordering and price.'));
      }
      return card;
    }

    card.append(element('p', window.HTFOCart.money(purchase.price_cents / 100) + ' per cartridge · Available to order'));
    const form = element('form', '');
    const quantityLabel = element('label', 'Quantity');
    const quantity = element('input', '', { type: 'number', min: 1, max: 99, step: 1, required: '' });
    quantity.value = fitment.quantity || 1;
    quantityLabel.append(quantity);
    const optionLabel = element('label', 'Purchase option');
    const option = element('select', '');
    option.append(
      element('option', 'One-time purchase', { value: 'once' }),
      element('option', 'Annual AutoShip', { value: 'annual' }),
    );
    optionLabel.append(option);
    const message = element('p', '', { role: 'status' });
    form.append(quantityLabel, optionLabel, element('button', 'Add to cart', { type: 'submit', class: 'add-cart' }), message);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const added = window.HTFOCart.addPublishedFilter(purchase.sku, quantity.valueAsNumber, option.value === 'annual');
      message.textContent = added ? 'Added to your cart.' : 'Unable to add this quantity. Check your cart or contact HTFO.';
    });
    card.append(form);
    return card;
  }

  try {
    const response = await fetch('filter-compatibility.json');
    if (!response.ok) throw new Error('Filter catalog unavailable');
    const data = await response.json();
    const products = new Map(data.products.map(product => [product.id, product]));
    if (products.size !== data.products.length || !Object.keys(data.brands).length) {
      throw new Error('Invalid filter catalog');
    }
    const brandKey = query.get('brand') === 'Vita Spa' ? 'Vita Spas' : query.get('brand');
    const brands = Object.keys(data.brands).sort();
    fill(brand, 'Choose brand', brands);

    function updateYears() {
      const fitments = data.brands[brand.value]?.models[model.value]?.fitments || [];
      const years = new Set();
      for (const match of fitments) {
        if (match.status !== 'verified' || !Number.isInteger(match.fromYear) || !Number.isInteger(match.throughYear)) continue;
        for (let y = Math.max(1900, match.fromYear); y <= Math.min(2100, match.throughYear); y++) years.add(y);
      }
      fill(year, 'Unknown or another year', [...years].sort().reverse());
    }

    function render() {
      results.replaceChildren();
      const selectedBrand = data.brands[brand.value];
      const selectedModel = selectedBrand?.models[model.value];
      const fitments = selectedModel?.fitments || [];
      const selectedYear = Number(year.value);
      const matches = fitments.filter(match => year.value && match.status === 'verified' && match.source
        && selectedYear >= match.fromYear && selectedYear <= match.throughYear);
      const matchedProduct = matches.length === 1 && products.get(matches[0].productId);
      const hasVerifiedSpecs = matchedProduct?.status === 'verified' && matchedProduct.sources?.length
        && matchedProduct.dimensions && matchedProduct.areaSqFt > 0 && matchedProduct.top && matchedProduct.bottom;
      const exact = hasVerifiedSpecs ? matches[0] : null;
      const ids = exact ? [exact.productId] : [...new Set([
        ...(selectedModel?.candidates || selectedBrand?.options || []),
        ...fitments.map(match => match.productId),
      ])];
      const cards = ids.filter(id => products.has(id));
      if (!selectedBrand) status.textContent = 'Choose your spa brand to begin.';
      else if (model.value === 'other') status.textContent = 'We don’t have this model on file. Contact HTFO to confirm the right cartridge.';
      else if (!selectedModel) status.textContent = 'Choose your model to narrow the filter options.';
      else if (exact) status.textContent = 'Verified replacement for the selected model and year.';
      else if (cards.length) status.textContent = 'Compare these cartridges. HTFO can help confirm fit for your spa.';
      else status.textContent = 'No cartridge match on file for this model. Contact HTFO for help.';
      if (model.value === 'other') return;

      for (const id of cards) {
        const product = products.get(id);
        const purchase = exact && product.sku && window.HTFOCart?.publishedFilter(product.sku);
        const reference = exact || fitments.find(match => match.productId === id && match.status === 'documented');
        results.append(productCard(product, reference, purchase));
      }
    }

    function updateModels() {
      const names = Object.keys(data.brands[brand.value]?.models || {});
      fill(model, 'Choose model', names);
      if (names.length) model.append(element('option', 'My model isn’t listed', { value: 'other' }));
      updateYears();
    }

    if (brands.includes(brandKey)) brand.value = brandKey;
    updateModels();
    if (brand.value && query.has('model')) {
      model.value = Object.hasOwn(data.brands[brand.value].models, query.get('model')) ? query.get('model') : 'other';
      updateYears();
    }
    if ([...year.options].some(option => option.value === query.get('year'))) year.value = query.get('year');

    brand.addEventListener('change', () => { updateModels(); render(); });
    model.addEventListener('change', () => { updateYears(); render(); });
    year.addEventListener('change', render);
    window.addEventListener('htfo:catalog-ready', render);
    render();
  } catch (error) {
    fill(brand, 'Choose brand', []);
    fill(model, 'Choose model', []);
    fill(year, 'Unknown or another year', []);
    results.replaceChildren();
    status.textContent = 'Filter information could not be loaded. Call HTFO for help finding your cartridge.';
    console.warn(error.message);
  }
})();
