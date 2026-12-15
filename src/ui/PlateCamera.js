/**
 * PlateCamera — foto da placa no formulário de visita + máscara/validação.
 * - Máscara nos campos data-field="placa"/"placaAcomp" (web e app): antiga
 *   ABC-1234, Mercosul ABC1D23; aria-invalid quando preenchida e inválida.
 * - Botão "Fotografar placa" só no app nativo (web idêntica): plugin Camera se
 *   presente, senão seletor de arquivo com capture="environment" do WebView.
 * - OCR sem custo: TextDetector do aparelho quando existe; senão manual assistido
 *   (miniatura ao lado do campo + foco no campo p/ digitar conferindo a foto).
 *   Nenhuma foto é enviada a IA paga por este módulo.
 * - A foto fica pendente (KacPlatePhoto.take) e o VisitorRepository a anexa no
 *   salvar se o servidor aceitar; senão guarda local (OfflineSync) e audita.
 */
(function (root) {
  'use strict';
  var VM = function () { return root.ValidationManager; };
  function mask(v) { return VM() && VM().formatPlate ? VM().formatPlate(v) : String(v || '').toUpperCase(); }
  function valid(v) { return !v || (VM() && VM().isValidMercosulOrOld(v)); }

  var pending = null; // {dataUrl, at}
  root.KacPlatePhoto = {
    set: function (dataUrl) { pending = dataUrl ? { dataUrl: dataUrl, at: Date.now() } : null; },
    peek: function () { return pending && pending.dataUrl; },
    take: function () { var p = pending; pending = null; return p && p.dataUrl; },
    clear: function () { pending = null; }
  };

  // OCR local gratuito quando o aparelho oferece (Shape Detection API).
  async function ocrLocal(dataUrl) {
    if (typeof root.TextDetector !== 'function' || typeof root.createImageBitmap !== 'function') return null;
    try {
      var blob = await (await root.fetch(dataUrl)).blob();
      var bmp = await root.createImageBitmap(blob);
      var blocks = await new root.TextDetector().detect(bmp);
      var text = (blocks || []).map(function (b) { return b.rawValue || ''; }).join(' ').toUpperCase().replace(/[^A-Z0-9]/g, ' ');
      var m = text.match(/[A-Z]{3}\s?\d[A-Z0-9]\d{2}/);
      if (!m) return null;
      var plate = m[0].replace(/\s/g, '');
      return valid(plate) ? mask(plate) : null;
    } catch (_) { return null; }
  }
  root.KacPlateCamera = { ocrLocal: ocrLocal, mask: mask };

  function downscale(dataUrl) {
    return new Promise(function (resolve) {
      var img = new root.Image();
      img.onload = function () {
        try {
          var max = 1280, scale = Math.min(1, max / Math.max(img.width, img.height));
          var c = root.document.createElement('canvas');
          c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.72));
        } catch (_) { resolve(dataUrl); }
      };
      img.onerror = function () { resolve(dataUrl); };
      img.src = dataUrl;
    });
  }

  async function capture(input, thumb, note) {
    var dataUrl = null, cam = root.KacNative && root.KacNative.plugin('Camera');
    if (cam && cam.getPhoto) {
      try {
        var photo = await cam.getPhoto({ quality: 72, width: 1280, allowEditing: false, resultType: 'dataUrl', source: 'CAMERA' });
        dataUrl = photo && photo.dataUrl;
      } catch (_) { return; } // cancelou
    } else {
      dataUrl = await new Promise(function (resolve) {
        var f = root.document.createElement('input');
        f.type = 'file'; f.accept = 'image/*'; f.setAttribute('capture', 'environment');
        f.onchange = function () {
          var file = f.files && f.files[0]; if (!file) return resolve(null);
          var r = new root.FileReader(); r.onload = function () { resolve(r.result); }; r.onerror = function () { resolve(null); }; r.readAsDataURL(file);
        };
        f.click();
      });
    }
    if (!dataUrl) return;
    dataUrl = await downscale(dataUrl);
    root.KacPlatePhoto.set(dataUrl);
    if (thumb) { thumb.src = dataUrl; thumb.hidden = false; }
    var plate = await ocrLocal(dataUrl);
    if (plate) { input.value = plate; input.dispatchEvent(new root.Event('input', { bubbles: true })); if (note) note.textContent = 'Placa lida da foto: confira antes de salvar.'; }
    else if (note) note.textContent = 'Foto anexada. Digite a placa conferindo a foto.';
    input.focus();
  }

  function attach(doc) {
    var native = !!(root.KacNative && root.KacNative.isNative());
    doc.querySelectorAll('input[data-field="placa"],input[data-field="placaAcomp"]').forEach(function (input) {
      if (input.__kacPlate) return; input.__kacPlate = true;
      input.setAttribute('autocapitalize', 'characters'); input.setAttribute('autocomplete', 'off');
      input.addEventListener('input', function () {
        var before = input.value, after = mask(before);
        if (after !== before) input.value = after;
        if (valid(input.value.trim())) input.removeAttribute('aria-invalid'); else input.setAttribute('aria-invalid', 'true');
      });
      input.addEventListener('blur', function () { if (input.value.trim()) input.value = mask(input.value); });
      if (!native || input.getAttribute('data-field') !== 'placa') return;
      var btn = doc.createElement('button');
      btn.type = 'button'; btn.className = 'btn-outline kac-plate-cam'; btn.textContent = '📷 Fotografar placa';
      var thumb = doc.createElement('img');
      thumb.alt = 'Foto da placa'; thumb.hidden = true; thumb.style.cssText = 'display:block;max-width:220px;border-radius:8px;margin-top:6px';
      var note = doc.createElement('small'); note.setAttribute('role', 'status'); note.setAttribute('aria-live', 'polite');
      btn.addEventListener('click', function () { capture(input, thumb, note); });
      input.insertAdjacentElement('afterend', note);
      input.insertAdjacentElement('afterend', thumb);
      input.insertAdjacentElement('afterend', btn);
    });
  }
  if (root.document) {
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', function () { attach(root.document); });
    else attach(root.document);
    // Formulários podem ser montados depois; reanexa ao abrir modal (idempotente).
    root.document.addEventListener('click', function () { setTimeout(function () { attach(root.document); }, 50); }, true);
  }
  root.KacPlateCamera.attach = attach;
})(typeof window !== 'undefined' ? window : globalThis);
