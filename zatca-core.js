/*
 * ZATCA Phase 2 invoice checker, core rules. Runs in the browser and in Node.
 * Nothing here talks to a server. The invoice stays on the device.
 * Rule codes and the English messages follow the ZATCA validation rules
 * (BR-KSA-*, BR-CO-*, BR-S/Z/E/O-*). The Arabic fixes are written for developers and accountants.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ZatcaCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var NS = {
    inv: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
    cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
    cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
    ext: 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2'
  };

  /* ---------- small helpers ---------- */
  function elementsOf(node) {
    var out = [], c = node.childNodes;
    for (var i = 0; i < c.length; i++) if (c[i].nodeType === 1) out.push(c[i]);
    return out;
  }
  function matches(el, qn) {
    var p = qn.split(':'), pre = p[0], local = p[1];
    return el.localName === local && el.namespaceURI === NS[pre];
  }
  function kids(el, qn) {
    if (!el) return [];
    return elementsOf(el).filter(function (c) { return matches(c, qn); });
  }
  function path(el, p) {
    var parts = p.split('/'), cur = [el];
    for (var i = 0; i < parts.length; i++) {
      var next = [];
      for (var j = 0; j < cur.length; j++) next = next.concat(kids(cur[j], parts[i]));
      cur = next;
    }
    return cur;
  }
  function first(el, p) { var r = path(el, p); return r.length ? r[0] : null; }
  function txt(n) { return n ? (n.textContent || '').trim() : ''; }
  function val(el, p) { return txt(first(el, p)); }
  function num(s) { if (s === '' || s == null) return NaN; return /^-?\d+(\.\d+)?$/.test(String(s).trim()) ? parseFloat(s) : NaN; }
  function r2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }
  function close(a, b, tol) { return Math.abs(a - b) <= (tol == null ? 0.0101 : tol); }
  function fmt(x) { return (Math.round(x * 100) / 100).toFixed(2); }
  function utf8len(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
    return Buffer.byteLength(s, 'utf8');
  }
  function b64decode(s) {
    var clean = String(s).replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) return null;
    var bin;
    if (typeof atob === 'function') bin = atob(clean); else bin = Buffer.from(clean, 'base64').toString('binary');
    var u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function bytesToUtf8(u) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(u);
    return Buffer.from(u).toString('utf8');
  }
  function bytesToB64(u) {
    var s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64');
  }

  /* ---------- rule catalog: severity follows what the ZATCA gateway returns ---------- */
  var RULES = {
    'XML-PARSE': ['error', 'The file is not well-formed XML', 'الملف ليس XML سليماً. افتح الملف في محرر، وتأكد من إغلاق كل وسم، ومن أن الترميز UTF-8، ومن عدم وجود نص قبل السطر الأول <?xml.'],
    'XSD_ZATCA_INVALID': ['error', 'Invalid content, a mandatory element is missing or in the wrong place', 'عنصر إلزامي مفقود أو في غير مكانه. أضف العنصر المذكور بالمسار نفسه وبترتيب UBL 2.1.'],
    'BR-KSA-EN16931-01': ['error', 'Business process (BT-23) must be reporting:1.0', 'قيمة cbc:ProfileID يجب أن تكون reporting:1.0 بالضبط.'],
    'BR-KSA-EN16931-02': ['error', 'Tax currency code (BT-6) must be SAR', 'قيمة cbc:TaxCurrencyCode يجب أن تكون SAR دائماً، حتى لو كانت عملة الفاتورة غير الريال.'],
    'BR-KSA-68': ['error', 'Tax currency code (BT-6) must exist in an invoice', 'أضف cbc:TaxCurrencyCode بقيمة SAR بعد DocumentCurrencyCode.'],
    'BR-KSA-03': ['error', 'The invoice must contain a unique identifier (UUID) (KSA-1) containing only letters, digits and dashes', 'الـ UUID مفقود أو يحتوي رموزاً غير مسموحة. استخدم UUID قياسياً بالصيغة 8-4-4-4-12 ولا تضع رقم الفاتورة مكانه.'],
    'UUID-Errors': ['warning', 'UUID is not in the standard 8-4-4-4-12 format', 'الـ UUID ليس بالصيغة القياسية 8-4-4-4-12. ولّد UUID صحيحاً لكل فاتورة.'],
    'BR-KSA-04': ['error', 'The document issue date (BT-2) must be less or equal to the current date', 'تاريخ الإصدار بعد تاريخ اليوم. تحقق من ساعة الخادم والمنطقة الزمنية (توقيت السعودية UTC+3).'],
    'DATE-FORMAT': ['error', 'IssueDate must be written YYYY-MM-DD', 'صيغة التاريخ يجب أن تكون YYYY-MM-DD مثل 2026-12-03.'],
    'BR-KSA-70': ['error', 'The invoice must contain Invoice Issue Time (KSA-25) in the format hh:mm:ss', 'وقت الإصدار مفقود أو بصيغة خاطئة. الصيغة المقبولة hh:mm:ss مثل 19:20:30 أو hh:mm:ssZ للتوقيت العالمي.'],
    'BR-KSA-05': ['error', 'The invoice type code (BT-3) must be one of 388, 386, 381, 383', 'قيمة InvoiceTypeCode غير مقبولة. المقبول: 388 فاتورة، 386 فاتورة دفعة مقدمة، 381 إشعار دائن، 383 إشعار مدين.'],
    'BR-KSA-06': ['error', 'The invoice transaction code (KSA-2) must exist and respect the NNPNESB structure', 'الخاصية name في InvoiceTypeCode سبع خانات NNPNESB: أول خانتين 01 للفاتورة الضريبية أو 02 للمبسطة، والخمس الباقية كل واحدة 0 أو 1 (طرف ثالث، اسمية، تصدير، ملخصة، ذاتية). مثال: 0100000.'],
    'BR-KSA-07': ['error', 'Self billing is not allowed (KSA-2 position 7 cannot be 1) for export invoices (position 5 = 1)', 'لا يمكن أن تكون الفاتورة تصديراً وذاتية الإصدار معاً. اجعل إحدى الخانتين 0.'],
    'BR-KSA-33': ['error', 'Each invoice must have an invoice counter value (KSA-16)', 'عداد الفاتورة ICV مفقود. أضف cac:AdditionalDocumentReference بـ cbc:ID = ICV وفي cbc:UUID رقماً متصاعداً.'],
    'BR-KSA-34': ['error', 'The invoice counter value (KSA-16) contains only digits', 'قيمة ICV يجب أن تكون أرقاماً فقط. لا تضع رقم الفاتورة أو نصاً هنا، فقط العداد المتسلسل للجهاز.'],
    'BR-KSA-61': ['warning', 'Previous invoice hash (KSA-13) must exist in an invoice', 'بصمة الفاتورة السابقة PIH مفقودة. أضفها في AdditionalDocumentReference بـ ID = PIH. للفاتورة الأولى استخدم القيمة الابتدائية من المواصفات.'],
    'BR-KSA-26': ['warning', 'If the invoice contains the previous invoice hash (KSA-13), this hash must be base64 encoded SHA256', 'PIH ليس base64 صالحاً لبصمة SHA-256. انسخ بصمة الفاتورة السابقة كما هي بدون تعديل.'],
    'BR-KSA-27': ['warning', 'The document must contain a QR code (KSA-14), and this code must be base64Binary', 'رمز QR مفقود أو ليس base64. الفاتورة المبسطة تحتاج AdditionalDocumentReference بـ ID = QR.'],
    'QRCODE_INVALID': ['error', 'QR code structure is not valid', 'تركيب QR لا يطابق المواصفات. الأطوال تُحسب بالبايت لا بعدد الحروف، والطول من 128 إلى 255 يُكتب بصيغة DER الطويلة (0x81 ثم بايت الطول). اسم عربي طويل هو السبب الأشهر.'],
    'invoiceTotal_QRCODE_INVALID': ['error', 'Invoice total in the QR does not match the invoice', 'الوسم 4 في QR يجب أن يساوي المبلغ المستحق PayableAmount (إجمالي الفاتورة شامل الضريبة بعد خصم الدفعات المقدمة)، بالتنسيق نفسه.'],
    'INVOICEHASH_QRCODE_INVALID': ['error', 'Invoice hash in the QR does not match the invoice', 'الوسم 6 في QR يجب أن يساوي بصمة الفاتورة المحسوبة. أي تغيير في الـ XML بعد حساب البصمة يكسرها.'],
    'BR-KSA-60': ['warning', 'Cryptographic stamp (KSA-15) must exist in simplified tax invoices', 'الفاتورة المبسطة لازم تحمل التوقيع الرقمي (ext:UBLExtensions) قبل إرسالها. هذا الفحص يمر على الفواتير غير الموقعة كمعاينة فقط.'],
    'BR-KSA-28': ['error', 'The cryptographic stamp must contain urn:oasis:names:specification:ubl:signature:1 for signature information ID', 'معرّف SignatureInformation في التوقيع يجب أن يكون urn:oasis:names:specification:ubl:signature:1.'],
    'BR-KSA-29': ['warning', 'The cryptographic stamp must contain urn:oasis:names:specification:ubl:signature:Invoice for referenced signature ID and signature ID', 'cac:Signature/cbc:ID و ReferencedSignatureID يجب أن يكونا urn:oasis:names:specification:ubl:signature:Invoice.'],
    'BR-KSA-30': ['error', 'The document cryptographic stamp must contain urn:oasis:names:specification:ubl:dsig:enveloped:xades for signature method', 'cac:Signature/cbc:SignatureMethod يجب أن تكون urn:oasis:names:specification:ubl:dsig:enveloped:xades.'],
    'HASH-MISMATCH': ['error', 'The invoice hash in the signature (DigestValue) does not match the invoice content', 'بصمة الفاتورة المخزنة في التوقيع لا تطابق محتوى الـ XML. هذا يعني أن الملف عُدّل بعد التوقيع (مسافة أو إعادة تنسيق تكفي)، أو أن البصمة حُسبت بطريقة خاطئة. البصمة = SHA-256 لنص C14N11 بعد حذف UBLExtensions و cac:Signature و QR.'],
    'BR-KSA-39': ['error', 'The invoice must contain the seller VAT registration number (BT-31)', 'الرقم الضريبي للبائع مفقود. أضفه في AccountingSupplierParty/Party/PartyTaxScheme/CompanyID.'],
    'BR-KSA-40': ['error', 'Invalid VAT number, the seller VAT number must be 15 digits starting and ending with 3', 'الرقم الضريبي للبائع يجب أن يكون 15 رقماً يبدأ بـ 3 وينتهي بـ 3. تأكد أنك لم تضع السجل التجاري أو الرقم الموحد 700.'],
    'BR-KSA-44': ['error', 'The buyer VAT registration number (BT-48) must contain 15 digits, first and last digit 3', 'الرقم الضريبي للعميل إن وُجد يجب أن يكون 15 رقماً يبدأ وينتهي بـ 3. إن لم يكن العميل مسجلاً بالضريبة احذف الحقل واستخدم معرّفاً آخر.'],
    'BR-CUSTOM-VALIDATION-01': ['error', 'Buyer VAT number must not be the same as the seller VAT number', 'الرقم الضريبي للعميل يساوي رقم البائع. تحقق من بيانات العميل.'],
    'BR-KSA-08': ['warning', 'The seller identification (BT-29) must exist once with a valid scheme ID (CRN, MOM, MLS, SAG, OTH, 700) and be alphanumeric', 'معرّف البائع الإضافي (السجل التجاري مثلاً) يوضع في PartyIdentification/ID مع schemeID مثل CRN، وبأحرف وأرقام فقط.'],
    'BR-KSA-09': ['warning', 'Seller address must contain street name, building number, postal code, city, district and country code', 'عنوان البائع ناقص. أكمل الشارع ورقم المبنى والرمز البريدي والمدينة والحي ورمز الدولة.'],
    'BR-KSA-37': ['warning', 'The seller address building number must contain 4 digits', 'رقم مبنى البائع يجب أن يكون 4 أرقام بالضبط.'],
    'BR-KSA-66': ['warning', 'Seller postal code (BT-38) must be 5 digits', 'الرمز البريدي للبائع يجب أن يكون 5 أرقام. لا تضع الرقم الإضافي.'],
    'BR-KSA-10': ['warning', 'Buyer address must contain a street, city and country code', 'عنوان العميل في الفاتورة القياسية ناقص. أضف الشارع والمدينة والدولة.'],
    'BR-KSA-63': ['warning', 'If the buyer country is SA, street, building number, postal code, city, district and country code are mandatory', 'العميل في السعودية: أكمل الشارع ورقم المبنى والرمز البريدي والمدينة والحي.'],
    'BR-KSA-67': ['warning', 'Buyer postal code must be 5 digits when the buyer country is SA', 'الرمز البريدي للعميل يجب أن يكون 5 أرقام.'],
    'BR-KSA-F-06-C23': ['warning', 'Buyer address must contain the street name', 'أضف اسم الشارع (cbc:StreetName) في عنوان العميل.'],
    'BR-KSA-F-06-C25': ['warning', 'Buyer address must contain the city', 'أضف المدينة (cbc:CityName) في عنوان العميل.'],
    'BR-KSA-14': ['error', 'The buyer identification (BT-46) must be provided with a valid scheme ID when the buyer is not VAT registered', 'العميل غير مسجل بالضريبة: لازم معرّف آخر في PartyIdentification/ID مع schemeID من القائمة (TIN, CRN, MOM, MLS, 700, SAG, NAT, GCC, IQA, OTH).'],
    'BR-KSA-81': ['warning', 'The other buyer ID (BT-46) must be present in the tax invoice where the buyer VAT number is not provided', 'الفاتورة الضريبية بدون رقم ضريبي للعميل تحتاج معرّفاً آخر للعميل.'],
    'BR-KSA-42': ['warning', 'Tax invoice without a buyer name (BT-44)', 'أضف اسم العميل في PartyLegalEntity/RegistrationName.'],
    'BR-KSA-15': ['warning', 'The tax invoice must contain the supply date (KSA-5)', 'الفاتورة الضريبية تحتاج تاريخ التوريد: cac:Delivery/cbc:ActualDeliveryDate.'],
    'BR-KSA-35': ['warning', 'If the invoice contains a supply end date (KSA-24), then it must contain a supply date (KSA-5)', 'تاريخ نهاية التوريد موجود بدون تاريخ بداية. أضف ActualDeliveryDate.'],
    'BR-KSA-36': ['warning', 'The supply end date (KSA-24) must be greater than or equal to the supply date (KSA-5)', 'تاريخ نهاية التوريد قبل تاريخ بدايته.'],
    'BR-KSA-17': ['error', 'Debit and credit notes must contain the reason (KSA-10) for the issuing', 'الإشعار الدائن أو المدين يحتاج سبب الإصدار في PaymentMeans/cbc:InstructionNote.'],
    'BR-KSA-56': ['error', 'Credit and debit notes must contain the billing reference (BT-25)', 'الإشعار يجب أن يشير للفاتورة الأصلية: cac:BillingReference/cac:InvoiceDocumentReference/cbc:ID.'],
    'BR-KSA-16': ['warning', 'Payment means code (BT-81) must be one of the ZATCA subset of UNTDID 4461', 'قيمة PaymentMeansCode غير مقبولة. المقبول: 10 نقداً، 30 تحويل، 42 حساب بنكي، 48 بطاقة، 1 غير محدد.'],
    'BR-KSA-18': ['error', 'VAT category code must be one of S, Z, E, O', 'رمز فئة الضريبة يجب أن يكون S أو Z أو E أو O.'],
    'BR-KSA-84': ['error', 'The VAT rate of a standard rated item must be 15 or 5', 'البند من الفئة S نسبته المقبولة 15 أو 5. القيمة تُكتب 15 وليس 0.15.'],
    'BR-S-05': ['error', 'Invoice line with VAT category S: the VAT rate must be greater than zero', 'البند من الفئة S (خاضع للنسبة العادية) نسبته صفر. إما أن النسبة خاطئة وإما أن الفئة يجب أن تكون Z أو E أو O.'],
    'BR-Z-05': ['error', 'Invoice line with VAT category Z: the VAT rate must be 0', 'البند من الفئة Z (صفرية) نسبته ليست صفراً. عدّل النسبة إلى 0 أو الفئة إلى S.'],
    'BR-E-05': ['error', 'Invoice line with VAT category E: the VAT rate must be 0', 'البند من الفئة E (معفى) نسبته ليست صفراً.'],
    'BR-KSA-11': ['error', 'Line with VAT category O (not subject to VAT): the VAT rate must be 0', 'البند من الفئة O (خارج النطاق) يجب أن تكون نسبته صفراً إن وُجدت.'],
    'BR-KSA-69': ['error', 'VAT breakdown with category Z, E or O must have a VAT exemption reason code (BT-121)', 'التفصيل الضريبي للفئة Z أو E أو O يحتاج TaxExemptionReasonCode (مثل VATEX-SA-32) و TaxExemptionReason داخل TaxCategory.'],
    'BR-KSA-23': ['warning', 'VAT breakdown with category E must have an exemption reason code', 'الفئة E تحتاج TaxExemptionReasonCode.'],
    'BR-KSA-52': ['error', 'The line VAT amount (KSA-11) is mandatory for tax invoices', 'ضريبة البند مفقودة. أضف cac:TaxTotal/cbc:TaxAmount داخل كل InvoiceLine.'],
    'BR-KSA-53': ['error', 'The line amount with VAT (KSA-12) is mandatory for tax invoices', 'المبلغ شامل الضريبة للبند مفقود. أضف cbc:RoundingAmount داخل TaxTotal الخاص بالبند.'],
    'BR-KSA-51': ['error', 'The line amount with VAT (KSA-12) must be the line net amount plus the line VAT amount', 'RoundingAmount في البند يجب أن يساوي صافي البند + ضريبة البند.'],
    'LINE-NET': ['error', 'Line net amount is not equal to quantity times price', 'LineExtensionAmount لا يساوي الكمية × السعر. تحقق من التقريب إلى خانتين، والخصم على مستوى البند.'],
    'LINE-VAT': ['error', 'Line VAT amount does not match net amount times the VAT rate', 'ضريبة البند لا تساوي الصافي × النسبة. أعد حسابها وقرّبها إلى خانتين.'],
    'BR-CO-10': ['error', 'Sum of invoice line net amounts must equal LineExtensionAmount', 'LineExtensionAmount في LegalMonetaryTotal يجب أن يساوي مجموع صافي البنود.'],
    'BR-CO-13': ['error', 'TaxExclusiveAmount must equal the sum of line amounts minus allowances plus charges', 'TaxExclusiveAmount يجب أن يساوي مجموع البنود ناقص الخصومات زائد الرسوم.'],
    'BR-CO-14': ['error', 'Total VAT amount must equal the sum of the VAT category tax amounts', 'مجموع TaxAmount في TaxTotal يجب أن يساوي مجموع ضرائب الفئات (TaxSubtotal).'],
    'BR-CO-15': ['error', 'Invoice total amount with VAT must equal the total without VAT plus the VAT', 'TaxInclusiveAmount يجب أن يساوي TaxExclusiveAmount + إجمالي الضريبة.'],
    'BR-CO-16': ['error', 'Amount due for payment must equal the total with VAT minus the prepaid amount', 'PayableAmount يجب أن يساوي TaxInclusiveAmount ناقص PrepaidAmount (زائد تقريب الدفع إن وُجد).'],
    'BR-CO-17': ['error', 'VAT category tax amount must equal the taxable amount times the rate divided by 100', 'TaxAmount داخل TaxSubtotal يجب أن يساوي TaxableAmount × النسبة ÷ 100 بعد التقريب إلى خانتين.'],
    'BR-S-08': ['error', 'The VAT category taxable amount must equal the sum of the line amounts of that category and rate', 'TaxableAmount لفئة ونسبة معينة يجب أن يساوي مجموع صافي البنود التي لها نفس الفئة والنسبة.'],
    'BR-KSA-CL-02': ['error', 'A currencyID attribute does not match the invoice currency', 'كل currencyID في المبالغ يجب أن يطابق عملة الفاتورة (SAR للمبالغ الضريبية).'],
    'BR-KSA-DEC-02': ['error', 'VAT rate out of range or more than two decimals', 'نسبة الضريبة يجب أن تكون بين 0 و 100 بخانتين عشريتين كحد أقصى.'],
    'LINE-FIELD': ['error', 'A line is missing a required field', 'بند ناقص. كل InvoiceLine يحتاج ID و InvoicedQuantity و LineExtensionAmount و Item/Name و Price/PriceAmount وفئة الضريبة.'],
    'LINE-QTY': ['error', 'Quantity must be greater than zero', 'الكمية يجب أن تكون أكبر من صفر. للمرتجع استخدم إشعار دائن.'],
    'LINE-PRICE': ['error', 'Price cannot be negative', 'السعر لا يمكن أن يكون سالباً.'],
    'LINE-NAME': ['error', 'Item name is missing', 'اسم البند مفقود.'],
    'NO-LINES': ['error', 'An invoice needs at least one line', 'الفاتورة بدون بنود. أضف InvoiceLine واحداً على الأقل.'],
    'INVOICE-ID': ['error', 'Invoice number (cbc:ID) is missing', 'رقم الفاتورة مفقود.'],
    'NOTE-MISSING-CUSTOMER': ['info', 'A walk-in customer is the minimum for a simplified invoice', 'الفاتورة المبسطة بدون عميل تُرسل بعميل نقدي، لا إجراء مطلوب.'],
    'UNSIGNED': ['info', 'The invoice is not signed yet, so the hash, QR stamp and signature were not verified', 'الفاتورة غير موقعة، فتم تخطي فحص البصمة والتوقيع. هذا طبيعي قبل التوقيع. وقّع الفاتورة ثم افحصها مرة أخرى للتحقق من البصمة و QR.']
  };

  function Report() { this.items = []; }
  Report.prototype.add = function (code, detail, where, level) {
    var r = RULES[code] || ['error', code, 'راجع الرسالة الأصلية.'];
    this.items.push({ code: code, level: level || r[0], message: r[1], fix: r[2], detail: detail || '', where: where || '' });
  };
  Report.prototype.has = function (code) { return this.items.some(function (i) { return i.code === code; }); };

  /* ---------- QR (TLV) ---------- */
  function parseTlv(bytes) {
    var tags = [], i = 0, problems = [];
    while (i < bytes.length) {
      var tag = bytes[i++];
      if (i >= bytes.length) { problems.push('الوسم ' + tag + ' بلا طول'); break; }
      var len = bytes[i++];
      if (len === 0x81) {
        if (i >= bytes.length) { problems.push('طول مقطوع عند الوسم ' + tag); break; }
        len = bytes[i++];
      } else if (len === 0x82) {
        if (i + 1 >= bytes.length) { problems.push('طول مقطوع عند الوسم ' + tag); break; }
        len = (bytes[i] << 8) | bytes[i + 1]; i += 2;
      } else if (len > 0x82) { problems.push('طول غير مدعوم عند الوسم ' + tag); break; }
      if (i + len > bytes.length) { problems.push('الوسم ' + tag + ' يعلن طولاً ' + len + ' بايت لكن المتبقي أقل'); break; }
      tags.push({ tag: tag, len: len, bytes: bytes.slice(i, i + len) });
      i += len;
    }
    return { tags: tags, problems: problems };
  }
  var TAG_NAMES = { 1: 'اسم البائع', 2: 'الرقم الضريبي', 3: 'الوقت', 4: 'إجمالي شامل الضريبة', 5: 'مبلغ الضريبة', 6: 'بصمة الفاتورة', 7: 'التوقيع', 8: 'المفتاح العام', 9: 'توقيع الشهادة' };

  function checkQr(b64, ctx, rep, where) {
    var raw = b64decode(b64);
    if (!raw) { rep.add('BR-KSA-27', 'قيمة QR ليست base64 صالحاً', where); return null; }
    var p = parseTlv(raw);
    p.problems.forEach(function (m) { rep.add('QRCODE_INVALID', m, where); });
    var byTag = {};
    p.tags.forEach(function (t) { byTag[t.tag] = t; });
    var simplified = ctx.simplified;
    var need = simplified ? [1, 2, 3, 4, 5, 6, 7, 8] : [1, 2, 3, 4, 5];
    need.forEach(function (n) { if (!byTag[n]) rep.add('QRCODE_INVALID', 'الوسم ' + n + ' (' + TAG_NAMES[n] + ') مفقود من QR', where); });
    function s(n) { return byTag[n] ? bytesToUtf8(byTag[n].bytes) : null; }
    if (s(2) && ctx.sellerVat && s(2) !== ctx.sellerVat) rep.add('QRCODE_INVALID', 'الرقم الضريبي في QR (' + s(2) + ') يخالف رقم البائع في الفاتورة (' + ctx.sellerVat + ')', where);
    if (s(1) && ctx.sellerName && s(1) !== ctx.sellerName) rep.add('QRCODE_INVALID', 'اسم البائع في QR يخالف RegistrationName في الفاتورة', where);
    if (s(3) && ctx.issueDate && s(3).slice(0, 10) !== ctx.issueDate) rep.add('QRCODE_INVALID', 'تاريخ QR (' + s(3) + ') يخالف IssueDate (' + ctx.issueDate + ')', where);
    if (s(4) != null && !isNaN(ctx.inclusive) && !close(parseFloat(s(4)), ctx.inclusive, 0.0001)) rep.add('invoiceTotal_QRCODE_INVALID', 'QR: ' + s(4) + '، الفاتورة: ' + ctx.inclusiveRaw, where);
    if (s(5) != null && !isNaN(ctx.taxTotal) && !close(parseFloat(s(5)), ctx.taxTotal, 0.0001)) rep.add('QRCODE_INVALID', 'مبلغ الضريبة في QR (' + s(5) + ') يخالف الفاتورة (' + ctx.taxRaw + ')', where);
    if (byTag[6] && ctx.hash) {
      var qh = s(6);
      if (qh !== ctx.hash) rep.add('INVOICEHASH_QRCODE_INVALID', 'QR: ' + qh + '، المحسوب: ' + ctx.hash, where);
    }
    return { tags: p.tags.map(function (t) { return { tag: t.tag, name: TAG_NAMES[t.tag] || 'وسم ' + t.tag, len: t.len, value: (t.tag >= 7 ? '(' + t.len + ' بايت)' : bytesToUtf8(t.bytes)) }; }) };
  }

  /* ---------- C14N 1.1 (inclusive) for hash ---------- */
  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;'); }
  function escA(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;'); }
  function canon(el, inherited, skip) {
    var nsOwn = {}, attrs = [], a, i;
    for (i = 0; i < el.attributes.length; i++) {
      a = el.attributes[i];
      if (a.name === 'xmlns') nsOwn[''] = a.value;
      else if (a.name.indexOf('xmlns:') === 0) nsOwn[a.name.slice(6)] = a.value;
      else attrs.push(a);
    }
    var scope = Object.assign({}, inherited.scope), out = {}, p;
    for (p in nsOwn) scope[p] = nsOwn[p];
    for (p in scope) {
      if (inherited.rendered[p] !== scope[p]) {
        if (p === '' && scope[p] === '' && inherited.rendered[p] === undefined) continue;
        out[p] = scope[p];
      }
    }
    var rendered = Object.assign({}, inherited.rendered, out);
    var s = '<' + el.tagName;
    Object.keys(out).sort().forEach(function (k) { s += k === '' ? ' xmlns="' + escA(out[k]) + '"' : ' xmlns:' + k + '="' + escA(out[k]) + '"'; });
    attrs.sort(function (x, y) {
      var u = (x.namespaceURI || '') + '\u0000' + (x.localName || x.name), v = (y.namespaceURI || '') + '\u0000' + (y.localName || y.name);
      return u < v ? -1 : u > v ? 1 : 0;
    });
    attrs.forEach(function (at) { s += ' ' + at.name + '="' + escA(at.value) + '"'; });
    s += '>';
    for (i = 0; i < el.childNodes.length; i++) {
      var c = el.childNodes[i];
      if (skip(c)) continue;
      if (c.nodeType === 1) s += canon(c, { scope: scope, rendered: rendered }, skip);
      else if (c.nodeType === 3 || c.nodeType === 4) s += esc(c.nodeValue);
    }
    return s + '</' + el.tagName + '>';
  }
  function invoiceHashInput(rootEl) {
    function isQR(n) {
      return matches(n, 'cac:AdditionalDocumentReference') && kids(n, 'cbc:ID').some(function (x) { return txt(x) === 'QR'; });
    }
    function skip(n) {
      return n.nodeType === 1 && ((n.localName === 'UBLExtensions' && n.namespaceURI === NS.ext) || matches(n, 'cac:Signature') || isQR(n));
    }
    return canon(rootEl, { scope: {}, rendered: {} }, skip);
  }
  async function sha256b64(str) {
    var data = new TextEncoder().encode(str);
    var buf = await (typeof crypto !== 'undefined' && crypto.subtle ? crypto.subtle : require('node:crypto').webcrypto.subtle).digest('SHA-256', data);
    return bytesToB64(new Uint8Array(buf));
  }

  /* ---------- the XML check ---------- */
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  function saudiToday() { return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10); }

  async function checkXml(xmlText, env) {
    var rep = new Report();
    var summary = {};
    var parseErrors = [];
    var doc;
    try {
      var parser = new env.DOMParser({ onError: function (lvl, m) { if (lvl !== 'warning') parseErrors.push(String(m)); } });
      doc = parser.parseFromString(xmlText.replace(/^\uFEFF/, ''), 'text/xml');
    } catch (e) { parseErrors.push(String(e && e.message || e)); }
    if (doc && doc.getElementsByTagName && doc.getElementsByTagName('parsererror').length) {
      parseErrors.push(doc.getElementsByTagName('parsererror')[0].textContent.split('\n')[0]);
    }
    if (!doc || !doc.documentElement || parseErrors.length) {
      rep.add('XML-PARSE', parseErrors[0] ? String(parseErrors[0]).replace(/\s+/g, ' ').slice(0, 200) : '', '');
      return finish(rep, summary);
    }
    var root = doc.documentElement;
    if (root.localName !== 'Invoice' || root.namespaceURI !== NS.inv) {
      rep.add('XSD_ZATCA_INVALID', 'العنصر الجذر يجب أن يكون Invoice في النطاق ' + NS.inv, '/');
      return finish(rep, summary);
    }
    var inv = root;

    // required header elements
    var req = ['cbc:ProfileID', 'cbc:ID', 'cbc:UUID', 'cbc:IssueDate', 'cbc:IssueTime', 'cbc:InvoiceTypeCode', 'cbc:DocumentCurrencyCode'];
    req.forEach(function (p) {
      if (!first(inv, p)) {
        if (p === 'cbc:ID') rep.add('INVOICE-ID', '', 'Invoice/cbc:ID');
        else if (p === 'cbc:UUID') rep.add('BR-KSA-03', 'cbc:UUID مفقود', 'Invoice/cbc:UUID');
        else if (p === 'cbc:IssueTime') rep.add('BR-KSA-70', 'cbc:IssueTime مفقود', 'Invoice/cbc:IssueTime');
        else rep.add('XSD_ZATCA_INVALID', 'العنصر ' + p + ' مفقود', 'Invoice/' + p);
      }
    });
    ['cac:AccountingSupplierParty', 'cac:AccountingCustomerParty', 'cac:LegalMonetaryTotal'].forEach(function (p) {
      if (!first(inv, p)) rep.add('XSD_ZATCA_INVALID', 'العنصر ' + p + ' مفقود' + (p === 'cac:AccountingCustomerParty' ? ' (مطلوب دائماً حتى في الفاتورة المبسطة)' : ''), 'Invoice/' + p);
    });
    if (!first(inv, 'cac:PaymentMeans') && false) { /* PaymentMeans optional in simplified; skipped */ }

    // every TaxScheme must carry ID
    var allTS = [];
    (function walk(n) { elementsOf(n).forEach(function (c) { if (matches(c, 'cac:TaxScheme')) allTS.push(c); walk(c); }); })(inv);
    allTS.forEach(function (ts) {
      var id = first(ts, 'cbc:ID');
      if (!id) rep.add('XSD_ZATCA_INVALID', 'cac:TaxScheme بدون cbc:ID (يجب أن تكون القيمة VAT)', pathOf(ts));
      else if (txt(id) !== 'VAT') rep.add('XSD_ZATCA_INVALID', 'قيمة cbc:ID داخل TaxScheme يجب أن تكون VAT (الحالية: ' + txt(id) + ')', pathOf(ts));
    });

    // header values
    var profile = val(inv, 'cbc:ProfileID');
    if (first(inv, 'cbc:ProfileID') && profile !== 'reporting:1.0') rep.add('BR-KSA-EN16931-01', 'القيمة الحالية: ' + profile, 'Invoice/cbc:ProfileID');
    var invId = val(inv, 'cbc:ID');
    if (first(inv, 'cbc:ID') && invId === '') rep.add('INVOICE-ID', '', 'Invoice/cbc:ID');
    var uuid = val(inv, 'cbc:UUID');
    if (first(inv, 'cbc:UUID')) {
      if (!/^[A-Za-z0-9-]+$/.test(uuid)) rep.add('BR-KSA-03', 'القيمة الحالية: "' + uuid + '"', 'Invoice/cbc:UUID');
      else if (!/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(uuid)) rep.add('UUID-Errors', 'القيمة الحالية: ' + uuid, 'Invoice/cbc:UUID');
    }
    var issueDate = val(inv, 'cbc:IssueDate');
    if (first(inv, 'cbc:IssueDate')) {
      if (!DATE_RE.test(issueDate) || isNaN(Date.parse(issueDate))) rep.add('DATE-FORMAT', 'القيمة الحالية: ' + issueDate, 'Invoice/cbc:IssueDate');
      else if (issueDate > saudiToday()) rep.add('BR-KSA-04', 'تاريخ الفاتورة ' + issueDate + ' وتاريخ اليوم بتوقيت السعودية ' + saudiToday(), 'Invoice/cbc:IssueDate');
    }
    var issueTime = val(inv, 'cbc:IssueTime');
    if (first(inv, 'cbc:IssueTime') && !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\dZ?$/.test(issueTime)) rep.add('BR-KSA-70', 'القيمة الحالية: "' + issueTime + '"', 'Invoice/cbc:IssueTime');

    var typeEl = first(inv, 'cbc:InvoiceTypeCode');
    var typeCode = txt(typeEl), typeName = typeEl ? (typeEl.getAttribute('name') || '') : '';
    if (typeEl) {
      if (['388', '386', '381', '383'].indexOf(typeCode) < 0) rep.add('BR-KSA-05', 'القيمة الحالية: "' + typeCode + '"', 'Invoice/cbc:InvoiceTypeCode');
      if (!/^0[12][01]{5}$/.test(typeName)) rep.add('BR-KSA-06', 'قيمة name الحالية: "' + typeName + '"', 'Invoice/cbc:InvoiceTypeCode/@name');
      else if (typeName[4] === '1' && typeName[6] === '1') rep.add('BR-KSA-07', 'name = ' + typeName, 'Invoice/cbc:InvoiceTypeCode/@name');
    }
    var isTax = /^01/.test(typeName), simplified = /^02/.test(typeName);
    var isNote = typeCode === '381' || typeCode === '383';
    var sellerParty = first(inv, 'cac:AccountingSupplierParty/cac:Party');
    var buyerParty = first(inv, 'cac:AccountingCustomerParty/cac:Party');

    // currency
    var docCur = val(inv, 'cbc:DocumentCurrencyCode');
    var taxCurEl = first(inv, 'cbc:TaxCurrencyCode');
    if (!taxCurEl) rep.add('BR-KSA-68', '', 'Invoice/cbc:TaxCurrencyCode');
    else if (txt(taxCurEl) !== 'SAR') rep.add('BR-KSA-EN16931-02', 'القيمة الحالية: ' + txt(taxCurEl), 'Invoice/cbc:TaxCurrencyCode');
    if (docCur && !/^[A-Z]{3}$/.test(docCur)) rep.add('XSD_ZATCA_INVALID', 'DocumentCurrencyCode يجب أن يكون رمز ISO 4217 من ثلاثة أحرف', 'Invoice/cbc:DocumentCurrencyCode');

    // ICV / PIH / QR
    var docRefs = kids(inv, 'cac:AdditionalDocumentReference');
    function refById(id) { return docRefs.filter(function (r) { return val(r, 'cbc:ID') === id; })[0] || null; }
    var icv = refById('ICV'), pih = refById('PIH'), qr = refById('QR');
    if (!icv) rep.add('BR-KSA-33', '', 'Invoice/cac:AdditionalDocumentReference[ICV]');
    else if (!/^\d+$/.test(val(icv, 'cbc:UUID'))) rep.add('BR-KSA-34', 'القيمة الحالية: "' + val(icv, 'cbc:UUID') + '"', 'AdditionalDocumentReference[ICV]/cbc:UUID');
    var pihVal = pih ? val(pih, 'cac:Attachment/cbc:EmbeddedDocumentBinaryObject') : '';
    if (!pih || pihVal === '') rep.add('BR-KSA-61', '', 'Invoice/cac:AdditionalDocumentReference[PIH]');
    else {
      var pb = b64decode(pihVal), okPih = false;
      if (pb) { if (pb.length === 32) okPih = true; else if (pb.length === 64 && /^[0-9a-fA-F]{64}$/.test(bytesToUtf8(pb))) okPih = true; }
      if (!okPih) rep.add('BR-KSA-26', 'القيمة الحالية: ' + pihVal.slice(0, 60), 'AdditionalDocumentReference[PIH]');
    }

    // signature section
    var extNode = first(inv, 'ext:UBLExtensions');
    var sigEl = first(inv, 'cac:Signature');
    var signed = !!extNode;
    if (sigEl) {
      var sid = val(sigEl, 'cbc:ID'), sm = val(sigEl, 'cbc:SignatureMethod');
      if (sid !== 'urn:oasis:names:specification:ubl:signature:Invoice') rep.add('BR-KSA-29', 'cac:Signature/cbc:ID الحالية: ' + sid, 'Invoice/cac:Signature/cbc:ID');
      if (sm !== 'urn:oasis:names:specification:ubl:dsig:enveloped:xades') rep.add('BR-KSA-30', 'SignatureMethod الحالية: ' + sm, 'Invoice/cac:Signature/cbc:SignatureMethod');
    } else if (signed) {
      rep.add('BR-KSA-29', 'عنصر cac:Signature غير موجود', 'Invoice/cac:Signature');
    }
    var digest = null;
    if (signed) {
      var sigInfoId = '';
      (function walk(n) { elementsOf(n).forEach(function (c) { if (c.localName === 'SignatureInformation') { var idn = kids(c, 'cbc:ID')[0]; if (idn) sigInfoId = txt(idn); } if (c.localName === 'DigestValue' && digest === null) { var par = c.parentNode; if (par && par.getAttribute && par.getAttribute('Id') === 'invoiceSignedData') digest = txt(c); } walk(c); }); })(extNode);
      if (sigInfoId && sigInfoId !== 'urn:oasis:names:specification:ubl:signature:1') rep.add('BR-KSA-28', 'القيمة الحالية: ' + sigInfoId, 'ext:UBLExtensions/.../SignatureInformation/cbc:ID');
    }

    // parties
    var sellerVat = sellerParty ? val(sellerParty, 'cac:PartyTaxScheme/cbc:CompanyID') : '';
    var sellerName = sellerParty ? val(sellerParty, 'cac:PartyLegalEntity/cbc:RegistrationName') : '';
    if (sellerParty) {
      if (sellerVat === '') rep.add('BR-KSA-39', '', 'AccountingSupplierParty/Party/PartyTaxScheme/CompanyID');
      else if (!/^3\d{13}3$/.test(sellerVat)) rep.add('BR-KSA-40', 'القيمة الحالية: "' + sellerVat + '"', 'AccountingSupplierParty/.../CompanyID');
      var pid = kids(sellerParty, 'cac:PartyIdentification').map(function (p) { return first(p, 'cbc:ID'); }).filter(Boolean);
      if (pid.length !== 1 || ['CRN', 'MOM', 'MLS', 'SAG', 'OTH', '700'].indexOf(pid[0].getAttribute('schemeID') || '') < 0 || !/^[A-Za-z0-9]+$/.test(txt(pid[0]))) {
        rep.add('BR-KSA-08', pid.length ? 'schemeID=' + (pid[0].getAttribute('schemeID') || '(فارغ)') + '، القيمة=' + txt(pid[0]) : 'لا يوجد PartyIdentification', 'AccountingSupplierParty/Party/PartyIdentification');
      }
      var sa = first(sellerParty, 'cac:PostalAddress');
      var sMiss = [];
      [['cbc:StreetName', 'الشارع'], ['cbc:BuildingNumber', 'رقم المبنى'], ['cbc:CitySubdivisionName', 'الحي'], ['cbc:CityName', 'المدينة'], ['cbc:PostalZone', 'الرمز البريدي'], ['cac:Country/cbc:IdentificationCode', 'رمز الدولة']].forEach(function (f) { if (!sa || val(sa, f[0]) === '') sMiss.push(f[1]); });
      if (sMiss.length) rep.add('BR-KSA-09', 'الناقص: ' + sMiss.join('، '), 'AccountingSupplierParty/Party/PostalAddress');
      if (sa && val(sa, 'cbc:BuildingNumber') !== '' && !/^\d{4}$/.test(val(sa, 'cbc:BuildingNumber'))) rep.add('BR-KSA-37', 'القيمة الحالية: ' + val(sa, 'cbc:BuildingNumber'), 'PostalAddress/cbc:BuildingNumber');
      if (sa && val(sa, 'cbc:PostalZone') !== '' && !/^\d{5}$/.test(val(sa, 'cbc:PostalZone'))) rep.add('BR-KSA-66', 'القيمة الحالية: ' + val(sa, 'cbc:PostalZone'), 'PostalAddress/cbc:PostalZone');
      if (sellerName === '') rep.add('XSD_ZATCA_INVALID', 'اسم البائع (PartyLegalEntity/RegistrationName) مفقود', 'AccountingSupplierParty/Party/PartyLegalEntity');
    }
    if (buyerParty) {
      var buyerVat = val(buyerParty, 'cac:PartyTaxScheme/cbc:CompanyID');
      var buyerName = val(buyerParty, 'cac:PartyLegalEntity/cbc:RegistrationName');
      var ba = first(buyerParty, 'cac:PostalAddress');
      var bCountry = ba ? val(ba, 'cac:Country/cbc:IdentificationCode') : '';
      if (buyerVat !== '') {
        if (!/^3\d{13}3$/.test(buyerVat)) rep.add('BR-KSA-44', 'القيمة الحالية: "' + buyerVat + '"', 'AccountingCustomerParty/.../CompanyID');
        if (buyerVat === sellerVat && sellerVat !== '') rep.add('BR-CUSTOM-VALIDATION-01', buyerVat, 'AccountingCustomerParty/.../CompanyID');
      }
      if (isTax) {
        if (buyerName === '') rep.add('BR-KSA-42', '', 'AccountingCustomerParty/Party/PartyLegalEntity/RegistrationName');
        if (buyerVat === '') {
          var bpid = kids(buyerParty, 'cac:PartyIdentification').map(function (p) { return first(p, 'cbc:ID'); }).filter(Boolean)[0];
          if (!bpid) rep.add('BR-KSA-81', '', 'AccountingCustomerParty/Party/PartyIdentification');
          else if (['TIN', 'CRN', 'MOM', 'MLS', '700', 'SAG', 'NAT', 'GCC', 'IQA', 'OTH'].indexOf(bpid.getAttribute('schemeID') || '') < 0) rep.add('BR-KSA-14', 'schemeID الحالي: "' + (bpid.getAttribute('schemeID') || '') + '"', 'AccountingCustomerParty/Party/PartyIdentification/cbc:ID');
        }
        if (!ba || val(ba, 'cbc:StreetName') === '') rep.add('BR-KSA-F-06-C23', '', 'AccountingCustomerParty/Party/PostalAddress/cbc:StreetName');
        if (!ba || val(ba, 'cbc:CityName') === '') rep.add('BR-KSA-F-06-C25', '', 'AccountingCustomerParty/Party/PostalAddress/cbc:CityName');
        if (bCountry === 'SA') {
          var bMiss = [];
          [['cbc:BuildingNumber', 'رقم المبنى'], ['cbc:PostalZone', 'الرمز البريدي'], ['cbc:CitySubdivisionName', 'الحي']].forEach(function (f) { if (val(ba, f[0]) === '') bMiss.push(f[1]); });
          if (bMiss.length) rep.add('BR-KSA-63', 'الناقص: ' + bMiss.join('، '), 'AccountingCustomerParty/Party/PostalAddress');
          if (val(ba, 'cbc:PostalZone') !== '' && !/^\d{5}$/.test(val(ba, 'cbc:PostalZone'))) rep.add('BR-KSA-67', 'القيمة الحالية: ' + val(ba, 'cbc:PostalZone'), 'PostalAddress/cbc:PostalZone');
        } else if (!bCountry) {
          rep.add('BR-KSA-10', 'رمز دولة العميل مفقود', 'AccountingCustomerParty/Party/PostalAddress/cac:Country');
        }
      }
    }

    // delivery
    var del = first(inv, 'cac:Delivery');
    var supply = del ? val(del, 'cbc:ActualDeliveryDate') : '', supplyEnd = del ? val(del, 'cbc:LatestDeliveryDate') : '';
    if (isTax && supply === '') rep.add('BR-KSA-15', '', 'Invoice/cac:Delivery/cbc:ActualDeliveryDate');
    if (supplyEnd !== '' && supply === '') rep.add('BR-KSA-35', '', 'Invoice/cac:Delivery');
    if (supplyEnd !== '' && supply !== '' && supplyEnd < supply) rep.add('BR-KSA-36', supply + ' > ' + supplyEnd, 'Invoice/cac:Delivery');

    // payment means and notes
    var pm = first(inv, 'cac:PaymentMeans');
    var pmc = pm ? val(pm, 'cbc:PaymentMeansCode') : '';
    if (pmc !== '' && ['10', '30', '42', '48', '1'].indexOf(pmc) < 0) rep.add('BR-KSA-16', 'القيمة الحالية: ' + pmc, 'Invoice/cac:PaymentMeans/cbc:PaymentMeansCode');
    if (isNote) {
      if (!pm || val(pm, 'cbc:InstructionNote') === '') rep.add('BR-KSA-17', '', 'Invoice/cac:PaymentMeans/cbc:InstructionNote');
      if (val(inv, 'cac:BillingReference/cac:InvoiceDocumentReference/cbc:ID') === '') rep.add('BR-KSA-56', '', 'Invoice/cac:BillingReference');
    }

    // currency attributes
    var curBad = {};
    (function walk(n) { elementsOf(n).forEach(function (c) {
      if (c.getAttribute && c.hasAttribute('currencyID') && matches(c, 'cbc:' + c.localName) && !(c.parentNode && c.parentNode.localName === 'UBLDocumentSignatures')) {
        var cur = c.getAttribute('currencyID');
        var expected = (c.localName === 'TaxAmount' && c.parentNode && c.parentNode.localName === 'TaxTotal' && c.parentNode.parentNode === inv) ? 'SAR' : null;
        if (docCur && cur !== docCur && !(expected === 'SAR' && cur === 'SAR') && !(txt(taxCurEl) === cur && (c.localName === 'TaxAmount' || c.localName === 'RoundingAmount' && false))) curBad[cur + '|' + c.localName] = true;
      }
      if (c.localName !== 'UBLExtensions') walk(c);
    }); })(inv);
    var curKeys = Object.keys(curBad);
    if (curKeys.length) rep.add('BR-KSA-CL-02', 'عملة الفاتورة ' + docCur + ' لكن وُجدت currencyID مختلفة: ' + curKeys.slice(0, 4).join(', '), 'Invoice');

    /* ----- lines ----- */
    var lines = kids(inv, 'cac:InvoiceLine');
    if (!lines.length) rep.add('NO-LINES', '', 'Invoice/cac:InvoiceLine');
    var sumLines = 0, lineByCat = {}, linesOk = true;
    lines.forEach(function (ln, idx) {
      var n = idx + 1, where = 'InvoiceLine[' + n + ']';
      var isPrepay = kids(ln, 'cac:DocumentReference').some(function (d) { return val(d, 'cbc:DocumentTypeCode') === '386'; });
      var lid = val(ln, 'cbc:ID');
      var qEl = first(ln, 'cbc:InvoicedQuantity'), leEl = first(ln, 'cbc:LineExtensionAmount');
      var price = first(ln, 'cac:Price/cbc:PriceAmount');
      var nameTxt = val(ln, 'cac:Item/cbc:Name');
      var cat = first(ln, 'cac:Item/cac:ClassifiedTaxCategory');
      var miss = [];
      if (lid === '') miss.push('cbc:ID'); if (!qEl) miss.push('cbc:InvoicedQuantity'); if (!leEl) miss.push('cbc:LineExtensionAmount');
      if (!price) miss.push('cac:Price/cbc:PriceAmount'); if (!cat) miss.push('cac:Item/cac:ClassifiedTaxCategory');
      if (cat && (val(cat, 'cbc:ID') === '' || val(cat, 'cbc:Percent') === '')) miss.push('ClassifiedTaxCategory/ID و Percent');
      if (miss.length) { rep.add('LINE-FIELD', 'البند ' + n + ' ينقصه: ' + miss.join('، '), where); linesOk = false; }
      if (first(ln, 'cac:Item') && nameTxt === '') rep.add('LINE-NAME', 'البند ' + n, where);
      if (!first(ln, 'cac:Item')) { rep.add('LINE-FIELD', 'البند ' + n + ' بدون cac:Item', where); linesOk = false; }
      var q = qEl ? num(txt(qEl)) : NaN, le = leEl ? num(txt(leEl)) : NaN, pr = price ? num(txt(price)) : NaN;
      if (qEl && isNaN(q)) { rep.add('LINE-FIELD', 'الكمية في البند ' + n + ' ليست رقماً: ' + txt(qEl), where); linesOk = false; }
      if (leEl && isNaN(le)) { rep.add('LINE-FIELD', 'LineExtensionAmount في البند ' + n + ' ليس رقماً: ' + txt(leEl), where); linesOk = false; }
      if (price && isNaN(pr)) { rep.add('LINE-FIELD', 'السعر في البند ' + n + ' ليس رقماً: ' + txt(price), where); linesOk = false; }
      if (!isNaN(q) && q <= 0 && !isPrepay) rep.add('LINE-QTY', 'البند ' + n + ': ' + txt(qEl), where);
      if (!isNaN(pr) && pr < 0) rep.add('LINE-PRICE', 'البند ' + n + ': ' + txt(price), where);
      if (!isNaN(le)) sumLines += le; else linesOk = false;
      var hasLineAC = kids(ln, 'cac:AllowanceCharge').length > 0 || first(ln, 'cac:Price/cbc:BaseQuantity');
      if (!isNaN(q) && !isNaN(pr) && !isNaN(le) && !hasLineAC && !isPrepay && !close(r2(q * pr), le, 0.0101)) {
        rep.add('LINE-NET', 'البند ' + n + ': ' + txt(qEl) + ' × ' + txt(price) + ' = ' + fmt(q * pr) + ' لكن LineExtensionAmount = ' + txt(leEl), where);
      }
      // line tax
      var ltt = first(ln, 'cac:TaxTotal');
      var lTax = ltt ? num(val(ltt, 'cbc:TaxAmount')) : NaN, lRound = ltt ? num(val(ltt, 'cbc:RoundingAmount')) : NaN;
      if (!ltt || val(ltt, 'cbc:TaxAmount') === '') rep.add('BR-KSA-52', 'البند ' + n, where);
      if (!ltt || val(ltt, 'cbc:RoundingAmount') === '') rep.add('BR-KSA-53', 'البند ' + n, where);
      if (!isNaN(lTax) && !isNaN(lRound) && !isNaN(le) && !isPrepay && !close(le + lTax, lRound, 0.0101)) rep.add('BR-KSA-51', 'البند ' + n + ': ' + txt(leEl) + ' + ' + val(ltt, 'cbc:TaxAmount') + ' ≠ ' + val(ltt, 'cbc:RoundingAmount'), where);
      if (cat) {
        var cid = val(cat, 'cbc:ID'), pct = num(val(cat, 'cbc:Percent'));
        if (cid !== '' && ['S', 'Z', 'E', 'O'].indexOf(cid) < 0) rep.add('BR-KSA-18', 'البند ' + n + ': ' + cid, where);
        if (!isNaN(pct)) {
          if (pct < 0 || pct > 100 || Math.round(pct * 100) / 100 !== pct) rep.add('BR-KSA-DEC-02', 'البند ' + n + ': ' + pct, where);
          if (cid === 'S' && pct <= 0) rep.add('BR-S-05', 'البند ' + n + ': النسبة ' + pct, where);
          else if (cid === 'S' && pct !== 15 && pct !== 5) rep.add('BR-KSA-84', 'البند ' + n + ': النسبة ' + pct, where);
          if (cid === 'Z' && pct !== 0) rep.add('BR-Z-05', 'البند ' + n + ': النسبة ' + pct, where);
          if (cid === 'E' && pct !== 0) rep.add('BR-E-05', 'البند ' + n + ': النسبة ' + pct, where);
          if (cid === 'O' && pct !== 0) rep.add('BR-KSA-11', 'البند ' + n + ': النسبة ' + pct, where);
          if (!isNaN(le) && !isNaN(lTax) && !isPrepay && !close(r2(le * pct / 100), lTax, 0.0101)) rep.add('LINE-VAT', 'البند ' + n + ': ' + txt(leEl) + ' × ' + pct + '% = ' + fmt(le * pct / 100) + ' لكن الضريبة ' + val(ltt, 'cbc:TaxAmount'), where);
          var key = cid + '|' + pct;
          lineByCat[key] = (lineByCat[key] || 0) + (isNaN(le) ? 0 : le);
        }
      }
    });

    /* ----- totals ----- */
    var lmt = first(inv, 'cac:LegalMonetaryTotal');
    var T = {};
    if (lmt) {
      ['LineExtensionAmount', 'TaxExclusiveAmount', 'TaxInclusiveAmount', 'AllowanceTotalAmount', 'ChargeTotalAmount', 'PrepaidAmount', 'PayableRoundingAmount', 'PayableAmount'].forEach(function (k) {
        var e = first(lmt, 'cbc:' + k); T[k] = e ? num(txt(e)) : NaN; T[k + 'Raw'] = e ? txt(e) : '';
        if (e && isNaN(T[k])) rep.add('XSD_ZATCA_INVALID', k + ' ليس رقماً: ' + txt(e), 'LegalMonetaryTotal/cbc:' + k);
      });
      ['LineExtensionAmount', 'TaxExclusiveAmount', 'TaxInclusiveAmount', 'PayableAmount'].forEach(function (k) {
        if (T[k + 'Raw'] === '') rep.add('XSD_ZATCA_INVALID', 'LegalMonetaryTotal/cbc:' + k + ' مفقود', 'LegalMonetaryTotal/cbc:' + k);
      });
    }
    var taxTotals = kids(inv, 'cac:TaxTotal');
    var withSub = taxTotals.filter(function (t) { return kids(t, 'cac:TaxSubtotal').length; })[0] || null;
    var plainTT = taxTotals.filter(function (t) { return !kids(t, 'cac:TaxSubtotal').length; })[0] || null;
    if (!taxTotals.length) rep.add('XSD_ZATCA_INVALID', 'cac:TaxTotal مفقود', 'Invoice/cac:TaxTotal');
    else if (!withSub) rep.add('XSD_ZATCA_INVALID', 'لا يوجد cac:TaxTotal يحتوي cac:TaxSubtotal', 'Invoice/cac:TaxTotal');
    var totalTax = withSub ? num(val(withSub, 'cbc:TaxAmount')) : NaN;
    var allAC = kids(inv, 'cac:AllowanceCharge');
    var acAllow = 0, acCharge = 0;
    allAC.forEach(function (ac) {
      var amt = num(val(ac, 'cbc:Amount')); if (isNaN(amt)) return;
      var ind = val(ac, 'cbc:ChargeIndicator');
      var tc = first(ac, 'cac:TaxCategory');
      var key = tc ? val(tc, 'cbc:ID') + '|' + num(val(tc, 'cbc:Percent')) : null;
      if (ind === 'true') { acCharge += amt; if (key) lineByCat[key] = (lineByCat[key] || 0) + amt; }
      else { acAllow += amt; if (key) lineByCat[key] = (lineByCat[key] || 0) - amt; }
    });
    if (lmt && linesOk && lines.length) {
      if (!isNaN(T.LineExtensionAmount) && !close(r2(sumLines), T.LineExtensionAmount)) rep.add('BR-CO-10', 'مجموع البنود ' + fmt(sumLines) + ' لكن LineExtensionAmount = ' + T.LineExtensionAmountRaw, 'LegalMonetaryTotal/cbc:LineExtensionAmount');
      if (!isNaN(T.TaxExclusiveAmount) && !isNaN(T.LineExtensionAmount)) {
        var allow = !isNaN(T.AllowanceTotalAmount) ? T.AllowanceTotalAmount : 0, chg = !isNaN(T.ChargeTotalAmount) ? T.ChargeTotalAmount : 0;
        if (!close(T.LineExtensionAmount - allow + chg, T.TaxExclusiveAmount)) rep.add('BR-CO-13', fmt(T.LineExtensionAmount) + ' - ' + fmt(allow) + ' + ' + fmt(chg) + ' = ' + fmt(T.LineExtensionAmount - allow + chg) + ' لكن TaxExclusiveAmount = ' + T.TaxExclusiveAmountRaw, 'LegalMonetaryTotal/cbc:TaxExclusiveAmount');
      }
    }
    if (withSub) {
      var subs = kids(withSub, 'cac:TaxSubtotal'), sumSubTax = 0, subsOk = true;
      subs.forEach(function (sub, i) {
        var taxable = num(val(sub, 'cbc:TaxableAmount')), tax = num(val(sub, 'cbc:TaxAmount'));
        var tc = first(sub, 'cac:TaxCategory');
        var cid = tc ? val(tc, 'cbc:ID') : '', pct = tc ? num(val(tc, 'cbc:Percent')) : NaN;
        var where = 'TaxTotal/TaxSubtotal[' + (i + 1) + ']';
        if (isNaN(taxable) || isNaN(tax) || !tc || isNaN(pct)) { rep.add('XSD_ZATCA_INVALID', 'TaxSubtotal ' + (i + 1) + ' ينقصه TaxableAmount أو TaxAmount أو TaxCategory/Percent', where); subsOk = false; return; }
        sumSubTax += tax;
        if (!close(r2(taxable * pct / 100), tax)) rep.add('BR-CO-17', fmt(taxable) + ' × ' + pct + '% = ' + fmt(taxable * pct / 100) + ' لكن TaxAmount = ' + val(sub, 'cbc:TaxAmount'), where);
        if (cid !== '' && ['S', 'Z', 'E', 'O'].indexOf(cid) < 0) rep.add('BR-KSA-18', cid, where);
        if (cid === 'S' && pct <= 0) rep.add('BR-S-05', 'نسبة ' + pct + ' في تفصيل الضريبة', where);
        if (cid !== 'S' && cid !== '' && val(tc, 'cbc:TaxExemptionReasonCode') === '') rep.add('BR-KSA-69', 'الفئة ' + cid, where);
        if (cid !== 'S' && cid !== '' && val(tc, 'cbc:TaxExemptionReason') === '' && val(tc, 'cbc:TaxExemptionReasonCode') !== '') rep.add('BR-KSA-69', 'نص سبب الإعفاء TaxExemptionReason مفقود', where);
        var k = cid + '|' + pct;
        if (linesOk && lines.length && lineByCat[k] !== undefined && !close(r2(lineByCat[k]), taxable)) rep.add('BR-S-08', 'التفصيل ' + cid + ' ' + pct + '%: TaxableAmount = ' + val(sub, 'cbc:TaxableAmount') + ' ومجموع البنود المطابقة = ' + fmt(lineByCat[k]), where);
        else if (linesOk && lines.length && lineByCat[k] === undefined && !isNaN(taxable) && taxable !== 0) rep.add('BR-S-08', 'التفصيل ' + cid + ' ' + pct + '% بلا بنود بنفس الفئة والنسبة', where);
      });
      if (subsOk && !isNaN(totalTax) && !close(r2(sumSubTax), totalTax)) rep.add('BR-CO-14', 'مجموع ضرائب الفئات ' + fmt(sumSubTax) + ' لكن TaxTotal = ' + val(withSub, 'cbc:TaxAmount'), 'Invoice/cac:TaxTotal/cbc:TaxAmount');
    }
    if (plainTT && withSub && docCur === 'SAR' && !close(num(val(plainTT, 'cbc:TaxAmount')), totalTax)) rep.add('BR-CO-14', 'TaxTotal المختصر ' + val(plainTT, 'cbc:TaxAmount') + ' يخالف TaxTotal التفصيلي ' + val(withSub, 'cbc:TaxAmount'), 'Invoice/cac:TaxTotal');
    if (lmt && !isNaN(T.TaxExclusiveAmount) && !isNaN(T.TaxInclusiveAmount) && !isNaN(totalTax) && !close(T.TaxExclusiveAmount + totalTax, T.TaxInclusiveAmount)) {
      rep.add('BR-CO-15', fmt(T.TaxExclusiveAmount) + ' + ' + fmt(totalTax) + ' = ' + fmt(T.TaxExclusiveAmount + totalTax) + ' لكن TaxInclusiveAmount = ' + T.TaxInclusiveAmountRaw, 'LegalMonetaryTotal/cbc:TaxInclusiveAmount');
    }
    if (lmt && !isNaN(T.TaxInclusiveAmount) && !isNaN(T.PayableAmount)) {
      var pre = !isNaN(T.PrepaidAmount) ? T.PrepaidAmount : 0, rnd = !isNaN(T.PayableRoundingAmount) ? T.PayableRoundingAmount : 0;
      if (!close(T.TaxInclusiveAmount - pre + rnd, T.PayableAmount)) rep.add('BR-CO-16', fmt(T.TaxInclusiveAmount) + ' - ' + fmt(pre) + ' + ' + fmt(rnd) + ' = ' + fmt(T.TaxInclusiveAmount - pre + rnd) + ' لكن PayableAmount = ' + T.PayableAmountRaw, 'LegalMonetaryTotal/cbc:PayableAmount');
    }

    /* ----- hash + QR ----- */
    var computedHash = null;
    try { computedHash = await sha256b64(invoiceHashInput(inv)); } catch (e) { computedHash = null; }
    summary.hash = computedHash;
    if (signed && digest && computedHash && digest !== computedHash) rep.add('HASH-MISMATCH', 'المخزن: ' + digest + '، المحسوب: ' + computedHash, 'ext:UBLExtensions/.../DigestValue');
    summary.digest = digest;
    var qrVal = qr ? val(qr, 'cac:Attachment/cbc:EmbeddedDocumentBinaryObject') : '';
    var qrInfo = null;
    if (simplified && (!qr || qrVal === '')) {
      if (signed || true) rep.add('BR-KSA-27', signed ? '' : 'يُضاف QR عادةً عند التوقيع', 'Invoice/cac:AdditionalDocumentReference[QR]', signed ? 'warning' : 'info');
    }
    if (qr && qrVal !== '') {
      var sarTT = taxTotals.filter(function (t) { var a = first(t, 'cbc:TaxAmount'); return a && a.getAttribute('currencyID') === 'SAR'; })[0] || withSub;
      qrInfo = checkQr(qrVal, {
        simplified: simplified, sellerVat: sellerVat, sellerName: sellerName, issueDate: issueDate,
        inclusive: T.PayableAmount, inclusiveRaw: T.PayableAmountRaw, taxTotal: sarTT ? num(val(sarTT, 'cbc:TaxAmount')) : NaN, taxRaw: sarTT ? val(sarTT, 'cbc:TaxAmount') : '',
        hash: signed ? computedHash : null
      }, rep, 'AdditionalDocumentReference[QR]');
    }
    if (simplified && !signed) rep.add('BR-KSA-60', 'لم يتم العثور على ext:UBLExtensions', 'Invoice/ext:UBLExtensions', 'info');
    if (!signed) rep.add('UNSIGNED', '', 'Invoice');

    summary.type = typeName + ' / ' + typeCode;
    summary.kindAr = simplified ? 'فاتورة مبسطة (B2C، إبلاغ Reporting)' : isTax ? 'فاتورة ضريبية قياسية (B2B، اعتماد Clearance)' : '';
    if (isNote) summary.kindAr += typeCode === '381' ? ' - إشعار دائن' : ' - إشعار مدين';
    summary.invoiceNumber = invId; summary.signed = signed; summary.lines = lines.length;
    summary.qr = qrInfo;
    summary.totals = { net: T.TaxExclusiveAmountRaw, tax: withSub ? val(withSub, 'cbc:TaxAmount') : '', gross: T.TaxInclusiveAmountRaw, payable: T.PayableAmountRaw };
    return finish(rep, summary);
  }

  function pathOf(n) {
    var parts = [];
    while (n && n.nodeType === 1) { parts.unshift((n.prefix ? n.prefix + ':' : '') + n.localName); n = n.parentNode; }
    return parts.join('/');
  }

  function finish(rep, summary) {
    var order = { error: 0, warning: 1, info: 2 };
    var hashBroken = rep.items.some(function (i) { return i.code === 'HASH-MISMATCH'; });
    var items = rep.items.filter(function (i) { return !(hashBroken && i.code === 'INVOICEHASH_QRCODE_INVALID'); }).sort(function (a, b) { return order[a.level] - order[b.level]; });
    var errors = items.filter(function (i) { return i.level === 'error'; }).length;
    var warnings = items.filter(function (i) { return i.level === 'warning'; }).length;
    return { valid: errors === 0, errors: errors, warnings: warnings, items: items, summary: summary };
  }

  /* ---------- form mode: the Inspector rules (same logic as the laravel-fatoora package) ---------- */
  function checkFields(inv) {
    var rep = new Report();
    var type = inv.type || 'simplified', kind = inv.kind || 'invoice', seller = inv.seller || {}, buyer = inv.buyer || null;
    var vat = String(seller.vat || '');
    if (!/^3\d{13}3$/.test(vat)) rep.add('BR-KSA-40', vat ? 'القيمة الحالية: ' + vat : 'الحقل فارغ', 'الرقم الضريبي للبائع');
    if (!String(seller.name || '').trim()) rep.add('XSD_ZATCA_INVALID', 'اسم البائع مفقود', 'اسم البائع');
    if (type === 'standard') {
      if (!buyer || !(buyer.name || buyer.vat || buyer.street || buyer.city)) rep.add('XSD_ZATCA_INVALID', 'الفاتورة القياسية تحتاج بيانات العميل (cac:AccountingCustomerParty)', 'العميل');
      else {
        if (buyer.vat && !/^3\d{13}3$/.test(buyer.vat)) rep.add('BR-KSA-44', 'القيمة الحالية: ' + buyer.vat, 'الرقم الضريبي للعميل');
        if (buyer.vat && buyer.vat === vat && vat !== '') rep.add('BR-CUSTOM-VALIDATION-01', buyer.vat, 'الرقم الضريبي للعميل');
        if (!buyer.name) rep.add('BR-KSA-42', '', 'اسم العميل');
        if (!buyer.street) rep.add('BR-KSA-F-06-C23', '', 'عنوان العميل');
        if (!buyer.city) rep.add('BR-KSA-F-06-C25', '', 'عنوان العميل');
      }
    } else if (!buyer || !buyer.name) rep.add('NOTE-MISSING-CUSTOMER', '', 'العميل');
    if (kind !== 'invoice') {
      if (!String(inv.billing_reference || '').trim()) rep.add('BR-KSA-56', '', 'رقم الفاتورة الأصلية');
      if (!String(inv.reason || '').trim()) rep.add('BR-KSA-17', '', 'سبب الإشعار');
    }
    if (!String(inv.id || '').trim()) rep.add('INVOICE-ID', '', 'رقم الفاتورة');
    var lines = inv.lines || [];
    if (!lines.length) rep.add('NO-LINES', '', 'البنود');
    var net = 0, tax = 0, allNum = true;
    lines.forEach(function (l, i) {
      var n = i + 1, w = 'البند ' + n;
      var q = num(String(l.qty)), p = num(String(l.price)), r = num(String(l.vat_rate));
      if (isNaN(q) || isNaN(p) || isNaN(r)) { rep.add('LINE-FIELD', 'البند ' + n + ': الكمية أو السعر أو نسبة الضريبة فارغة أو ليست رقماً', w); allNum = false; return; }
      if (q <= 0) rep.add('LINE-QTY', 'البند ' + n + ': ' + q, w);
      if (p < 0) rep.add('LINE-PRICE', 'البند ' + n + ': ' + p, w);
      if (r < 0 || r > 100) rep.add('BR-KSA-DEC-02', 'البند ' + n + ': ' + r, w);
      if (!String(l.name || '').trim()) rep.add('LINE-NAME', 'البند ' + n, w);
      var cat = l.category || (r > 0 ? 'S' : 'Z');
      if (cat === 'S' && r > 0 && r !== 15 && r !== 5) rep.add('BR-KSA-84', 'البند ' + n + ': النسبة ' + r, w);
      if (cat !== 'S' && !String(l.exemption_code || '').trim()) rep.add('BR-KSA-69', 'البند ' + n + ' فئة ' + cat, w);
      var ln = r2(q * p); net += ln; tax += r2(ln * r / 100);
    });
    if (inv.issue_date) {
      if (!DATE_RE.test(inv.issue_date)) rep.add('DATE-FORMAT', 'القيمة الحالية: ' + inv.issue_date, 'تاريخ الإصدار');
      else if (inv.issue_date > saudiToday()) rep.add('BR-KSA-04', inv.issue_date, 'تاريخ الإصدار');
    }
    if (inv.uuid) {
      if (!/^[A-Za-z0-9-]+$/.test(inv.uuid)) rep.add('BR-KSA-03', inv.uuid, 'UUID');
      else if (!/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(inv.uuid)) rep.add('UUID-Errors', inv.uuid, 'UUID');
    }
    if (inv.payable !== '' && inv.payable != null && allNum && lines.length) {
      var pay = num(String(inv.payable));
      if (isNaN(pay)) rep.add('BR-CO-16', 'المبلغ المستحق ليس رقماً', 'المبلغ المستحق');
      else if (!close(net + tax, pay, 0.005)) rep.add('BR-CO-16', 'المحسوب ' + fmt(net + tax) + ' (صافي ' + fmt(net) + ' + ضريبة ' + fmt(tax) + ') لكن المدخل ' + inv.payable, 'المبلغ المستحق');
    }
    var nameBytes = utf8len(String(seller.name || ''));
    if (nameBytes > 127) rep.add('QRCODE_INVALID', 'اسم البائع ' + nameBytes + ' بايت. الأطوال فوق 127 تُكتب بصيغة DER الطويلة. تحقق أن نظامك يفعل ذلك.', 'اسم البائع', 'info');
    var res = finish(rep, { net: fmt(net), tax: fmt(tax), gross: fmt(net + tax) });
    return res;
  }

  /* ---------- QR only ---------- */
  function checkQrOnly(b64) {
    var rep = new Report();
    var info = checkQr(String(b64).trim(), { simplified: false, sellerVat: '', sellerName: '', issueDate: '', inclusive: NaN, taxTotal: NaN }, rep, 'QR');
    // phase 2 tags
    if (info) {
      var present = info.tags.map(function (t) { return t.tag; });
      if (present.indexOf(6) < 0) rep.add('QRCODE_INVALID', 'الوسوم 6 و 7 و 8 (المرحلة الثانية) غير موجودة. هذا QR بصيغة المرحلة الأولى.', 'QR', 'warning');
    }
    var out = finish(rep, { qr: info });
    return out;
  }

  return {
    RULES: RULES, checkXml: checkXml, checkFields: checkFields, checkQrOnly: checkQrOnly,
    invoiceHashInput: invoiceHashInput, sha256b64: sha256b64, parseTlv: parseTlv, b64decode: b64decode, bytesToB64: bytesToB64
  };
});
