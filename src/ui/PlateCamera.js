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
 *
 * Genérico (relatórios de ocorrência reutilizam): KacPlateCamera.capturePhoto
 * ({source:'camera'|'upload'}) e compressPhoto(dataUrl) — JPEG redimensionado
 * e recomprimido até caber em MAX_PHOTO_BYTES (350 KB), sem tocar na placa.
 */
(function (root) {
  'use strict';
  var MAX_PHOTO_BYTES = 350 * 1024;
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

  // Tamanho aproximado em bytes do conteúdo de uma data URL base64.
  function dataUrlBytes(dataUrl) {
    var s = String(dataUrl || ''), i = s.indexOf(',');
    if (i < 0) return s.length;
    var b64 = s.length - i - 1, pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor(b64 * 3 / 4) - pad);
  }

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

  // Redimensiona p/ no máx. maxDim e baixa a qualidade até caber em maxBytes.
  function compressPhoto(dataUrl, opts) {
    opts = opts || {};
    var maxDim = opts.maxDim || 1280, maxBytes = opts.maxBytes || MAX_PHOTO_BYTES;
    return new Promise(function (resolve) {
      var img = new root.Image();
      img.onload = function () {
        try {
          var dim = maxDim, quality = 0.72, out = dataUrl;
          for (var attempt = 0; attempt < 8; attempt++) {
            var scale = Math.min(1, dim / Math.max(img.width, img.height));
            var c = root.document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            out = c.toDataURL('image/jpeg', quality);
            if (dataUrlBytes(out) <= maxBytes) break;
            if (quality > 0.42) quality -= 0.1; else dim = Math.round(dim * 0.75);
          }
          resolve(out);
        } catch (_) { resolve(dataUrl); }
      };
      img.onerror = function () { resolve(dataUrl); };
      img.src = dataUrl;
    });
  }
  function downscale(dataUrl) { return compressPhoto(dataUrl); }

  function pickFile(source) {
    return new Promise(function (resolve) {
      var f = root.document.createElement('input');
      f.type = 'file'; f.accept = 'image/*';
      if (source === 'camera') f.setAttribute('capture', 'environment');
      f.onchange = function () {
        var file = f.files && f.files[0]; if (!file) return resolve(null);
        var r = new root.FileReader(); r.onload = function () { resolve(r.result); }; r.onerror = function () { resolve(null); }; r.readAsDataURL(file);
      };
      f.click();
    });
  }

  /* Captura genérica: câmera nativa (app) ou seletor de arquivo (web/app).
     Devolve data URL JPEG já comprimida (≤350 KB) ou null se cancelou. */
  async function capturePhoto(opts) {
    opts = opts || {};
    var source = opts.source === 'upload' ? 'upload' : 'camera';
    var dataUrl = null, cam = root.KacNative && root.KacNative.plugin('Camera');
    if (source === 'camera' && cam && cam.getPhoto) {
      try {
        var photo = await cam.getPhoto({ quality: 72, width: 1280, allowEditing: false, resultType: 'dataUrl', source: 'CAMERA' });
        dataUrl = photo && photo.dataUrl;
      } catch (_) { return null; } // cancelou
    } else {
      dataUrl = await pickFile(source);
    }
    if (!dataUrl) return null;
    return compressPhoto(dataUrl, opts);
  }

  root.KacPlateCamera = { ocrLocal: ocrLocal, mask: mask, capturePhoto: capturePhoto,
    compressPhoto: compressPhoto, downscale: downscale, dataUrlBytes: dataUrlBytes, MAX_PHOTO_BYTES: MAX_PHOTO_BYTES };

  async function capture(input, thumb, note) {
    var dataUrl = await capturePhoto({ source: 'camera' });
    if (!dataUrl) return;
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
  if (typeof module !== 'undefined') module.exports = root.KacPlateCamera;
})(typeof window !== 'undefined' ? window : globalThis);
