(function () {
  'use strict';
  var Z = window.ZatcaCore;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var LEVEL = { error: 'خطأ', warning: 'تحذير', info: 'ملاحظة' };
  var lastReport = '';

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  /* tabs */
  $$('.tab').forEach(function (t) {
    t.addEventListener('click', function () {
      $$('.tab').forEach(function (x) { x.setAttribute('aria-selected', x === t ? 'true' : 'false'); });
      $$('.panel').forEach(function (p) { p.hidden = p.id !== t.getAttribute('aria-controls'); });
      $('#result').hidden = true;
    });
  });

  function render(res, kind) {
    var box = $('#result'); box.hidden = false; box.innerHTML = '';
    var verdict = el('div', 'verdict ' + (res.valid ? 'ok' : 'bad'));
    var title = el('strong', null, res.valid ? (res.warnings ? 'لا توجد أخطاء مانعة، مع ' + res.warnings + ' تحذير' : 'الفاتورة سليمة، لا توجد أخطاء') : 'وُجدت ' + res.errors + ' ' + (res.errors === 1 ? 'خطأ' : 'أخطاء') + (res.warnings ? ' و' + res.warnings + ' تحذير' : ''));
    verdict.appendChild(title);
    verdict.appendChild(el('p', null, res.valid ? 'هذا الفحص يغطي البنية والحقول الإلزامية والحسابات و QR والبصمة. الفحص النهائي تجريه بوابة فاتورة نفسها.' : 'صحّح الأخطاء بالترتيب. كثير من الأخطاء اللاحقة تختفي بإصلاح الأولى.'));
    box.appendChild(verdict);

    var s = res.summary || {};
    if (kind === 'xml' && (s.type || s.invoiceNumber)) {
      var dl = el('dl', 'summary');
      [['نوع الفاتورة', s.kindAr || s.type], ['رقم الفاتورة', s.invoiceNumber], ['عدد البنود', s.lines], ['التوقيع', s.signed ? 'موقّعة' : 'غير موقّعة'],
        ['الإجمالي بدون ضريبة', s.totals && s.totals.net], ['الضريبة', s.totals && s.totals.tax], ['الإجمالي شامل الضريبة', s.totals && s.totals.gross], ['بصمة الفاتورة المحسوبة', s.hash]].forEach(function (r) {
        if (r[1] === undefined || r[1] === null || r[1] === '') return;
        dl.appendChild(el('dt', null, r[0])); var dd = el('dd', null, String(r[1])); if (r[0].indexOf('بصمة') === 0) dd.className = 'mono'; dl.appendChild(dd);
      });
      box.appendChild(dl);
    }
    if (kind === 'fields' && s.net !== undefined) {
      var dl2 = el('dl', 'summary');
      [['الإجمالي بدون ضريبة', s.net], ['الضريبة', s.tax], ['الإجمالي شامل الضريبة', s.gross]].forEach(function (r) { dl2.appendChild(el('dt', null, r[0])); dl2.appendChild(el('dd', null, r[1])); });
      box.appendChild(dl2);
    }
    var lines = [];
    if (res.items.length) {
      var list = el('ol', 'findings');
      res.items.forEach(function (it) {
        var li = el('li', 'finding ' + it.level);
        var head = el('div', 'fh');
        head.appendChild(el('span', 'badge ' + it.level, LEVEL[it.level]));
        var code = el('a', 'code', it.code); code.href = codeHref(it.code); head.appendChild(code);
        li.appendChild(head);
        li.appendChild(el('p', 'fm', it.message)).setAttribute('lang', 'en');
        li.lastChild.setAttribute('dir', 'ltr');
        li.appendChild(el('p', 'fix', it.fix));
        if (it.detail) li.appendChild(el('p', 'detail', 'في ملفك: ' + it.detail));
        if (it.where) { var w = el('p', 'where', it.where); w.setAttribute('dir', 'ltr'); li.appendChild(w); }
        list.appendChild(li);
        lines.push('[' + LEVEL[it.level] + '] ' + it.code + ' | ' + it.message + '\n  الحل: ' + it.fix + (it.detail ? '\n  في الملف: ' + it.detail : '') + (it.where ? '\n  الموضع: ' + it.where : ''));
      });
      box.appendChild(list);
    }
    lastReport = (res.valid ? 'النتيجة: لا أخطاء' : 'النتيجة: ' + res.errors + ' أخطاء') + ' | ' + res.warnings + ' تحذيرات\n\n' + lines.join('\n\n') + '\n\nفحص مجاني: ' + location.href.split('#')[0];
    var act = el('div', 'actions');
    var copy = el('button', 'btn ghost', 'نسخ التقرير'); copy.type = 'button';
    copy.addEventListener('click', function () { navigator.clipboard.writeText(lastReport).then(function () { copy.textContent = 'تم النسخ'; setTimeout(function () { copy.textContent = 'نسخ التقرير'; }, 1500); }); });
    act.appendChild(copy);
    box.appendChild(act);

    if (kind === 'xml' && s.qr && s.qr.tags && s.qr.tags.length) box.appendChild(qrTable(s.qr));
    if (kind === 'qr' && s.qr && s.qr.tags) box.appendChild(qrTable(s.qr));

    if (!res.valid) {
      var cta = el('div', 'cta-inline');
      cta.innerHTML = 'تتكرر معك هذه الأخطاء؟ حزمة <strong>laravel-fatoora</strong> تمنعها قبل الإرسال: فحص مسبق، قاعدة أخطاء بالعربي، وإعادة إرسال آمنة. <a href="#next">شوف الحل</a>';
      box.appendChild(cta);
    }
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    box.focus({ preventScroll: true });
  }

  function qrTable(qr) {
    var wrap = el('div', 'qrbox');
    wrap.appendChild(el('h3', null, 'محتوى رمز QR بعد فك التشفير'));
    var t = el('table'); var hd = el('tr');
    ['الوسم', 'المعنى', 'الطول (بايت)', 'القيمة'].forEach(function (h) { hd.appendChild(el('th', null, h)); });
    t.appendChild(hd);
    qr.tags.forEach(function (x) {
      var tr = el('tr'); tr.appendChild(el('td', null, String(x.tag))); tr.appendChild(el('td', null, x.name)); tr.appendChild(el('td', null, String(x.len)));
      var v = el('td', 'mono', x.value); v.setAttribute('dir', 'auto'); tr.appendChild(v); t.appendChild(tr);
    });
    wrap.appendChild(t);
    return wrap;
  }

  function codeHref(code) {
    var slug = window.__CODES && window.__CODES[code];
    return slug ? window.__BASE + 'errors/' + slug + '.html' : '#';
  }

  /* XML tab */
  function runXml() {
    var txt = $('#xml-input').value;
    if (!txt.trim()) { $('#xml-hint').textContent = 'ألصق ملف XML أو ارفعه أولاً.'; return; }
    $('#xml-hint').textContent = '';
    Z.checkXml(txt, { DOMParser: window.DOMParser }).then(function (r) { render(r, 'xml'); });
  }
  $('#xml-run').addEventListener('click', runXml);
  $('#xml-file').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return;
    if (f.size > 3 * 1024 * 1024) { $('#xml-hint').textContent = 'الملف أكبر من 3 ميغابايت.'; return; }
    var rd = new FileReader();
    rd.onload = function () { $('#xml-input').value = rd.result; $('#xml-name').textContent = f.name; runXml(); };
    rd.readAsText(f, 'utf-8');
  });
  var drop = $('#xml-input');
  ['dragover', 'dragenter'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('drag'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function () { drop.classList.remove('drag'); }); });
  drop.addEventListener('drop', function (e) {
    e.preventDefault(); var f = e.dataTransfer.files[0]; if (!f) return;
    var rd = new FileReader(); rd.onload = function () { drop.value = rd.result; $('#xml-name').textContent = f.name; runXml(); }; rd.readAsText(f, 'utf-8');
  });
  function loadSample(name) {
    fetch(window.__BASE + 'samples/' + name).then(function (r) { return r.text(); }).then(function (t) { $('#xml-input').value = t; $('#xml-name').textContent = ''; runXml(); });
  }
  $('#sample-ok').addEventListener('click', function () { loadSample('valid-simplified.xml'); });
  $('#sample-bad').addEventListener('click', function () { loadSample('broken-simplified.xml'); });
  $('#xml-clear').addEventListener('click', function () { $('#xml-input').value = ''; $('#xml-name').textContent = ''; $('#result').hidden = true; });

  /* form tab */
  var tbody = $('#lines tbody');
  function addLine(v) {
    v = v || {};
    var tr = el('tr');
    function inp(name, type, ph, val, cls) { var td = el('td', cls); var i = el('input'); i.type = type; i.name = name; i.placeholder = ph || ''; if (val != null) i.value = val; if (type === 'number') i.step = 'any'; td.appendChild(i); tr.appendChild(td); return i; }
    inp('name', 'text', 'اسم البند', v.name);
    inp('qty', 'number', '1', v.qty != null ? v.qty : '1', 'num');
    inp('price', 'number', '0.00', v.price, 'num');
    inp('vat_rate', 'number', '15', v.vat_rate != null ? v.vat_rate : '15', 'num');
    var tdc = el('td'); var sel = el('select'); sel.name = 'category';
    [['S', 'S عادي'], ['Z', 'Z صفري'], ['E', 'E معفى'], ['O', 'O خارج النطاق']].forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; sel.appendChild(op); });
    tdc.appendChild(sel); tr.appendChild(tdc);
    inp('exemption_code', 'text', 'VATEX-SA-...', v.exemption_code);
    var tdx = el('td'); var rm = el('button', 'rm', '×'); rm.type = 'button'; rm.setAttribute('aria-label', 'حذف البند'); rm.addEventListener('click', function () { tr.remove(); }); tdx.appendChild(rm); tr.appendChild(tdx);
    tbody.appendChild(tr);
  }
  addLine({ name: '', qty: '1', price: '', vat_rate: '15' });
  $('#add-line').addEventListener('click', function () { addLine(); });
  function fv(n) { return ($('#f-' + n) ? $('#f-' + n).value : '').trim(); }
  $('#form-run').addEventListener('click', function () {
    var inv = {
      type: fv('type'), kind: fv('kind'), id: fv('id'), issue_date: fv('date'), uuid: fv('uuid'),
      billing_reference: fv('billing'), reason: fv('reason'), payable: fv('payable'),
      seller: { name: fv('sname'), vat: fv('svat') },
      buyer: { name: fv('bname'), vat: fv('bvat'), street: fv('bstreet'), city: fv('bcity') },
      lines: $$('tr', tbody).map(function (tr) {
        function g(n) { var e = tr.querySelector('[name=' + n + ']'); return e ? e.value.trim() : ''; }
        return { name: g('name'), qty: g('qty'), price: g('price'), vat_rate: g('vat_rate'), category: g('category'), exemption_code: g('exemption_code') };
      })
    };
    render(Z.checkFields(inv), 'fields');
  });
  $('#f-kind').addEventListener('change', function () { $('#note-fields').hidden = this.value === 'invoice'; });

  /* QR tab */
  $('#qr-run').addEventListener('click', function () {
    var v = $('#qr-input').value.trim();
    if (!v) { $('#qr-hint').textContent = 'ألصق نص QR (base64) أولاً.'; return; }
    $('#qr-hint').textContent = '';
    render(Z.checkQrOnly(v), 'qr');
  });

  /* privacy proof for the curious: no network calls are made by the checker */
})();
