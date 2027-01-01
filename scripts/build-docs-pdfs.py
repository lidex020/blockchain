#!/usr/bin/env python3
"""Generate LIDEX document PDFs with the official logo and green-white design.

Reads the document definitions from web/assets/js/docs-data.js (published docs
only) and writes one PDF per document to web/assets/pdf/.
Run:  /tmp/pdfenv/bin/python scripts/build-docs-pdfs.py
"""
import json
import os
import re
import sys

from fpdf import FPDF

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, 'web')
PDF_DIR = os.path.join(WEB, 'assets', 'pdf')
LOGO = os.path.join(WEB, 'brand', 'lidex-logo.png')

GREEN = (28, 143, 60)      # #1C8F3C
GREEN_DARK = (11, 107, 62)  # #0B6B3E
INK = (15, 59, 36)         # #0F3B24
BODY = (35, 50, 43)
MUTED = (92, 111, 101)
LINE = (221, 231, 223)


def load_docs():
    """Read the document definitions exported from docs-data.js as JSON."""
    path = os.path.join(WEB, 'assets', 'pdf', 'docs.json')
    with open(path, encoding='utf-8') as fh:
        return json.load(fh)


def strip_html(text):
    """Very small HTML stripper for the PDF body text."""
    text = re.sub(r'<(h3|p|li|td|tr|table|thead|tbody|div)[^>]*>', '\n', text)
    text = re.sub(r'</(h3|p|li|td|tr|table|thead|tbody|div)>', '', text)
    text = re.sub(r'<strong>|</strong>|<code>|</code>|<em>|</em>', '', text)
    text = re.sub(r'<[^>]+>', '', text)
    # Collapse whitespace
    lines = [ln.strip() for ln in text.split('\n')]
    return [ln for ln in lines if ln]


class DocPDF(FPDF):
    def __init__(self):
        super().__init__(orientation='P', unit='mm', format='A4')
        # Unicode-capable fonts so em-dashes and other characters render.
        self.add_font('DVS', '', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
        self.add_font('DVS', 'B', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')
        self.add_font('DVSB', '', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')

    def header(self):
        if self.page_no() == 1:
            return
        self.set_font('DVS', 'B', 8)
        self.set_text_color(*MUTED)
        self.cell(0, 6, 'LIDEX Documentation', align='L')
        self.cell(0, 6, 'LIDEX Mainnet', align='R', new_x='LMARGIN', new_y='NEXT')
        self.set_draw_color(*LINE)
        self.line(self.l_margin, self.get_y(), self.w - self.r_margin, self.get_y())
        self.ln(4)

    def footer(self):
        self.set_y(-14)
        self.set_font('DVS', '', 8)
        self.set_text_color(*MUTED)
        self.cell(0, 8, f'LIDEX  ·  Page {self.page_no()}', align='C')


def build_pdf(doc):
    pdf = DocPDF()
    pdf.set_margins(20, 20, 20)
    pdf.set_auto_page_break(auto=True, margin=18)
    pdf.add_page()

    # Logo
    if os.path.exists(LOGO):
        pdf.image(LOGO, x=20, y=18, w=14)
    # Title block
    pdf.set_y(20)
    pdf.set_font('DVSB', '', 20)
    pdf.set_text_color(*INK)
    pdf.multi_cell(0, 10, doc['title'])
    pdf.ln(2)
    pdf.set_font('DVS', '', 9)
    pdf.set_text_color(*MUTED)
    pdf.cell(0, 6, f"Category: {doc['category']}   ·   Updated: {doc['updated']}   ·   Version: {doc['version']}", new_x='LMARGIN', new_y='NEXT')
    pdf.set_draw_color(*GREEN)
    pdf.set_line_width(0.8)
    pdf.line(20, pdf.get_y() + 1, 190, pdf.get_y() + 1)
    pdf.ln(6)

    # Body
    pdf.set_font('DVS', '', 11)
    pdf.set_text_color(*BODY)
    for line in strip_html(doc['body']):
        if line.startswith('#'):
            pdf.set_font('DVSB', '', 13)
            pdf.set_text_color(*GREEN_DARK)
            pdf.multi_cell(0, 7, line.lstrip('# ').strip())
            pdf.set_font('DVS', '', 11)
            pdf.set_text_color(*BODY)
        else:
            pdf.multi_cell(0, 6, line)
        pdf.ln(1.5)

    out = os.path.join(PDF_DIR, doc['id'] + '.pdf')
    pdf.output(out)
    return out


def main():
    os.makedirs(PDF_DIR, exist_ok=True)
    docs = load_docs()
    created = 0
    for doc in docs:
        out = build_pdf(doc)
        print('wrote', os.path.relpath(out, ROOT))
        created += 1
    print(f'{created} PDFs generated')


if __name__ == '__main__':
    sys.exit(main())
