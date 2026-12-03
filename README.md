# ZATCA Invoice Checker | فاحص فاتورة ZATCA

Free browser tool that checks a ZATCA Phase 2 e-invoice (UBL 2.1 XML) before you send it, and explains each error in Arabic with a fix.

**Live tool: https://mohamed-haroun.github.io/zatca-invoice-checker/**

## ما هذه الأداة؟

فاحص مجاني للفاتورة الإلكترونية السعودية، المرحلة الثانية. تلصق ملف الـ XML أو ترفعه، فتحصل على الحكم: سليمة، أو قائمة الأخطاء بالتفصيل مع الحل لكل خطأ بالعربي.

- الفحص يتم داخل متصفحك. الفاتورة لا تُرسل لأي خادم.
- لا تسجيل ولا دفع.

## What it checks

- Structure: well-formed XML, Invoice root and namespaces, mandatory elements, TaxScheme, party order.
- Identity: seller and buyer VAT number format, commercial registration, national address.
- Invoice type: InvoiceTypeCode and its name (NNPNESB), simplified vs standard, credit and debit notes.
- Arithmetic: line net, line VAT, VAT breakdown per category, totals, amount due, prepayments, currencies.
- Sequence: UUID, ICV counter, PIH hash, date and time.
- QR and hash: QR TLV decoding, match of QR fields to the invoice, and the invoice hash (C14N 1.1 + SHA-256) compared with the stored DigestValue and QR tag 6.

## How to use

1. Open the live link above.
2. Paste your invoice XML, or drag the file into the box. Two official ZATCA SDK sample invoices are built in (the second one is edited on purpose to show errors).
3. Read the verdict and fix each listed error. You can also use the form tab to check the data before generating the XML.

## Run it locally

It is a static page, so there is nothing to install.

```bash
git clone https://github.com/mohamed-haroun/zatca-invoice-checker.git
cd zatca-invoice-checker
python3 -m http.server 8000
# open http://localhost:8000/
```

You can also open `index.html` directly in a browser.

## Limits

- It does not verify the digital signature or the CSID certificate, and it does not connect to ZATCA's gateway.
- An invoice that passes here can still be rejected because of the certificate, the signature, or a rule not covered. Always test on ZATCA's sandbox before production. The final decision is the gateway's.
- Hash method was checked against the official SDK sample invoices.

## Need this inside your Laravel app?

[laravel-fatoora](https://mohamedharoun.gumroad.com/l/laravel-fatoora) is a Laravel package for ZATCA Phase 2: pre-check before the counter is used, gateway errors explained in Arabic, safe resend, and certificate renewal. Tested on ZATCA's Integration Sandbox. It has not been run for a live taxpayer yet.

## Author

Mohamed Haroun, Laravel backend developer. [GitHub](https://github.com/mohamed-haroun) | [Portfolio](https://mohamedharoun.site)
