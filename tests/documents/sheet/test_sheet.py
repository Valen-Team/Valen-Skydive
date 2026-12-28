"""Executable unit and acceptance tests for desktop/documents/sheet.py."""

from __future__ import annotations

import csv
import hashlib
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

import openpyxl
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.formula import ArrayFormula

ROOT = Path(__file__).resolve().parents[3]
SHEET_PY = ROOT / 'desktop' / 'documents' / 'sheet.py'
FIXTURES_DIR = ROOT / 'tests' / 'fixtures' / 'xlsx'


def _load_sheet_module():
  spec = importlib.util.spec_from_file_location('skydive_doc_sheet_test', SHEET_PY)
  assert spec is not None and spec.loader is not None
  mod = importlib.util.module_from_spec(spec)
  spec.loader.exec_module(mod)
  return mod


sheet = _load_sheet_module()
DocumentToolError = sheet.DocumentToolError


def _sha256(path: Path) -> str:
  return hashlib.sha256(path.read_bytes()).hexdigest()


def _create_500_row_workbook(dest: Path) -> dict[str, dict]:
  """Create a realistic 500-row styled workbook with Chinese/Unicode headers, formulas, and a second sheet."""
  wb = openpyxl.Workbook()
  ws = wb.active
  ws.title = '采购明细'

  headers = ['编号', '供应商 · Vendor', '区域', '单价', '数量', '运费', '小计公式', '状态', '备注']
  header_fill = PatternFill('solid', fgColor='FF123D32')
  header_font = Font(name='Arial', size=11, bold=True, color='FFFFFFFF')
  thin = Side(style='thin', color='FFD1D5DB')
  border = Border(left=thin, right=thin, top=thin, bottom=thin)

  for c_idx, h in enumerate(headers, start=1):
    cell = ws.cell(row=1, column=c_idx, value=h)
    cell.fill = header_fill
    cell.font = header_font
    cell.border = border
    cell.alignment = Alignment(horizontal='center')
  ws.row_dimensions[1].height = 24

  widths = {'A': 12, 'B': 22, 'C': 12, 'D': 12, 'E': 10, 'F': 12, 'G': 16, 'H': 14, 'I': 24}
  for col_letter, width in widths.items():
    ws.column_dimensions[col_letter].width = width

  regions = ['华东', '华南', '华北', '西南']
  expected_by_id: dict[str, dict] = {}
  zebra_fill = PatternFill('solid', fgColor='FFF3F4F6')
  base_font_even = Font(name='Calibri', size=10, italic=True, color='FF1F2937')
  base_font_odd = Font(name='Verdana', size=10, bold=False, color='FF111827')

  for i in range(1, 501):
    r = i + 1
    item_id = f'ORD-{i:04d}'
    vendor = f'供应商_{((i * 37) % 89) + 10:02d}_Élite'
    region = regions[i % len(regions)]
    # Non-monotonic unit price with deterministic tie patterns and high outliers
    unit_price = 500 + (i % 10) if i % 37 == 0 else ((i * 73) % 450) + 15
    qty = (i % 9) + 2
    shipping = (i % 7) * 10 + 5
    status = '逾期' if i % 20 == 0 else ('异常' if i % 50 == 13 else '正常')
    note = f'批次-{i:03d} ({region})'

    row_vals = [item_id, vendor, region, unit_price, qty, shipping, f'=D{r}*E{r}+F{r}', status, note]
    row_height = 21.0 if i % 2 == 0 else 18.5
    ws.row_dimensions[r].height = row_height

    for c_idx, val in enumerate(row_vals, start=1):
      cell = ws.cell(row=r, column=c_idx, value=val)
      cell.border = border
      cell.font = base_font_even if i % 2 == 0 else base_font_odd
      if i % 2 == 0:
        cell.fill = zebra_fill
      if c_idx in (4, 6, 7):
        cell.number_format = '#,##0.00'

    expected_by_id[item_id] = {
      'vendor': vendor,
      'region': region,
      'unit_price': unit_price,
      'qty': qty,
      'shipping': shipping,
      'status': status,
      'note': note,
      'font_name': 'Calibri' if i % 2 == 0 else 'Verdana',
      'fill_fg': 'FFF3F4F6' if i % 2 == 0 else None,
      'row_height': row_height,
    }

  # Footer total row at row 502 (outside A1:I501 sort range)
  ws.cell(row=502, column=1, value='合计').font = Font(name='Arial', size=11, bold=True)
  ws.cell(row=502, column=4, value='=AVERAGE(D2:D501)').number_format = '#,##0.00'
  ws.cell(row=502, column=7, value='=SUM(G2:G501)').number_format = '#,##0.00'

  # Untouched second worksheet with styles and formulas
  ws2 = wb.create_sheet('说明与配置')
  ws2['A1'] = '税率'
  ws2['B1'] = 0.13
  ws2['B1'].number_format = '0.00%'
  ws2['A2'] = '系数示例'
  ws2['B2'] = '=B1*100'
  ws2['A1'].fill = PatternFill('solid', fgColor='FFE0F2FE')

  wb.save(dest)
  return expected_by_id


class SheetToolTests(unittest.TestCase):
  def test_sort_and_summary_reject_columns_outside_csv_table(self):
    with tempfile.TemporaryDirectory() as tmp:
      src, out = Path(tmp) / 'values.csv', Path(tmp) / 'sorted.csv'
      src.write_text('Item,Value\nB,20\nA,12\n', encoding='utf-8')
      for selector in ('Z', 3, '3', 0, -1):
        for op, options in [('sort', {'column': selector}), ('sort', {'by': ['Item', selector]}),
                            ('summarize', {'columns': selector}), ('summarize', {'groupBy': selector})]:
          with self.subTest(selector=selector, op=op, options=options):
            out.unlink(missing_ok=True)
            with self.assertRaises(DocumentToolError) as err:
              sheet.run(op, [src], out if op == 'sort' else None, options)
            self.assertEqual(err.exception.code, 'INVALID_OPTIONS')
            self.assertFalse(out.exists())
      for selector in ('Value', 'value', 2, '2', 'B'):
        with self.subTest(selector=selector):
          result = sheet.run('summarize', [src], None, {'columns': selector})
          self.assertEqual(result['preview']['stats']['Value']['sum'], 32)

      # String headers take precedence over A1 and numeric notation.
      src.write_text('Z,99\na,10\nb,20\n', encoding='utf-8')
      for selector, header in [('Z', 'Z'), ('99', '99')]:
        stats = sheet.run('summarize', [src], None, {'columns': selector})['preview']['stats']
        self.assertEqual(list(stats), [header])

  def test_csv_boolean_selector_cannot_match_a_string_header(self):
    with tempfile.TemporaryDirectory() as tmp:
      src, out = Path(tmp) / 'flags.csv', Path(tmp) / 'out.csv'
      src.write_text('True,False\n1,8\n2,5\n', encoding='utf-8')
      for flag in (False, True):
        with self.subTest(flag=flag):
          with self.assertRaises(DocumentToolError) as err:
            sheet.run('sort', [src], out, {'column': flag})
          self.assertEqual(err.exception.code, 'INVALID_OPTIONS')
          self.assertFalse(out.exists())
          with self.assertRaises(DocumentToolError):
            sheet.run('summarize', [src], None, {'columns': [flag]})
      for header, expected in [('True', 3), ('False', 13)]:
        stats = sheet.run('summarize', [src], None, {'columns': header})['preview']['stats']
        self.assertEqual(stats[header]['sum'], expected)

  def test_sort_and_summary_use_absolute_columns_in_selected_xlsx_range(self):
    with tempfile.TemporaryDirectory() as tmp:
      src, out = Path(tmp) / 'values.xlsx', Path(tmp) / 'sorted.xlsx'
      wb = openpyxl.Workbook()
      for row in [('Ignore', 'Item', 'Value'), (1, 'B', 20), (2, 'A', 12)]:
        wb.active.append(row)
      wb.save(src)
      wb.close()
      opts = {'range': 'B1:C3'}
      for selector in ('A', 1, 'D', 4):
        for op in ('sort', 'summarize'):
          with self.subTest(selector=selector, op=op):
            out.unlink(missing_ok=True)
            with self.assertRaises(DocumentToolError) as err:
              sheet.run(op, [src], out if op == 'sort' else None,
                        {**opts, 'column' if op == 'sort' else 'columns': selector})
            self.assertEqual(err.exception.code, 'INVALID_OPTIONS')
            self.assertFalse(out.exists())
      for selector in ('C', '3', 3, 'Value'):
        with self.subTest(selector=selector):
          summary = sheet.run('summarize', [src], None, {**opts, 'columns': selector, 'groupBy': 'B'})
          self.assertEqual(summary['preview']['groups']['A']['stats']['Value']['sum'], 12)
      out.unlink(missing_ok=True)
      sheet.run('sort', [src], out, {**opts, 'column': 'C'})
      wb = openpyxl.load_workbook(out)
      try:
        self.assertEqual(list(wb.active.values)[1:], [(1, 'A', 12), (2, 'B', 20)])
      finally:
        wb.close()

  def test_csv_sort_and_filter_to_xlsx_keep_preamble_and_staged_table_bounds(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      src = base / 'ledger.csv'
      original = 'Ledger;"Q1; branch"\nRegion;São Paulo\nItem;Valor\nB;1.234\nA;99,90\n'
      src.write_text(original, encoding='utf-8')
      prefix = [('Ledger', 'Q1; branch'), ('Region', 'São Paulo'), ('Item', 'Valor')]
      for operation, options, expected in [
        ('sort', {'column': 'Item'}, [('A', '99,90'), ('B', '1.234')]),
        ('filter', {'filters': [{'column': 'Item', 'op': 'eq', 'value': 'B'}]}, [('B', '1.234')]),
        ('filter', {'filters': [{'column': 'Item', 'op': 'eq', 'value': 'C'}]}, []),
      ]:
        with self.subTest(operation=operation, expected=expected):
          dest = base / f'{operation}-{len(expected)}.xlsx'
          result = sheet.run(operation, [src], dest, {'headerRow': 3, **options})
          self.assertEqual(src.read_text(encoding='utf-8'), original)
          wb = openpyxl.load_workbook(dest)
          try:
            self.assertEqual(list(wb.active.values), prefix + expected)
            self.assertTrue(wb.active['A3'].font.bold)
            self.assertFalse(wb.active['A1'].font.bold)
          finally:
            wb.close()
          if operation == 'filter':
            preview = result['preview']
            self.assertEqual(preview['headerRow'], 3)
            self.assertEqual(preview['range'], f'A1:B{3 + len(expected)}')
            if expected:
              summary = sheet.run('summarize', [dest], None, {'numberStyles': preview['numberStyles']})
              self.assertEqual(summary['preview']['stats']['Valor']['sum'], 1234)

  def test_summary_preserves_duplicate_headers_and_group_stats(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'values.csv'
      src.write_text('Item,Value,Value,Value [B]\nX,2,100,800\nY,3,200,900\n', encoding='utf-8')
      preview = sheet.run('summarize', [src], None, {'groupBy': 'Item'})['preview']
      stats = preview['stats']
      self.assertEqual(preview['headers'], ['Item', 'Value', 'Value', 'Value [B]'])
      self.assertEqual(len(stats), 4)
      self.assertEqual(stats['Value [B]']['sum'], 1700)
      keys = {entry['sum']: key for key, entry in stats.items() if 'sum' in entry}
      for selector, total, group_sum in [('B', 5, 2), (2, 5, 2), ('C', 300, 100), ('3', 300, 100)]:
        with self.subTest(selector=selector):
          key = keys[total]
          selected = sheet.run('summarize', [src], None, {'columns': selector})['preview']['stats']
          self.assertEqual(list(selected), [key])
          self.assertEqual(selected[key]['sum'], total)
          self.assertEqual(preview['groups']['X']['stats'][key]['sum'], group_sum)

  def test_runner_summary_keys_remain_distinct_after_preview_sanitization(self):
    # The runner clamps dictionary keys to 120 characters and strips control
    # characters. Check the public result, not just sheet.run's raw dictionary.
    long = 'a' * 117
    wide = '数' * 117
    cases = [
      [long, long, long + ' [note]'],
      [wide, wide, wide[:115] + '… [A]'],
      ['識' * 119 + '-X', '識' * 119 + '-Y', '識' * 119 + '…'],
      ['Value', 'Value', 'Value [A]'],
      ['Net\x01price', 'Net price', 'Net price [A]'],
      ['\x01', '\x02', 'A'],
    ]
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      for case_no, headers in enumerate(cases):
        for suffix in ('.csv', '.xlsx') if case_no < 4 else ('.csv',):
          with self.subTest(case=case_no, suffix=suffix):
            src = base / f'input-{case_no}{suffix}'
            rows = [headers + ['Group'], [2, 20, 200, 'X'], [3, 30, 300, 'Y']]
            if suffix == '.csv':
              with src.open('w', encoding='utf-8', newline='') as file:
                csv.writer(file).writerows(rows)
            else:
              wb = openpyxl.Workbook()
              for row in rows:
                wb.active.append(row)
              wb.save(src)
              wb.close()
            digest = _sha256(src)

            def run_summary(columns):
              payload = {'module': 'sheet', 'operation': 'summarize',
                         'inputs': [str(src)], 'output': None, 'readOnly': True,
                         'tempDir': str(base), 'options': {'columns': columns, 'groupBy': 'Group'}}
              proc = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                                    input=json.dumps(payload), text=True, capture_output=True, check=True)
              result = json.loads(proc.stdout)
              self.assertTrue(result['ok'])
              self.assertEqual(_sha256(src), digest)
              return result['result']['preview']

            summary = run_summary([1, 2, 3, 'Group'])
            stats = summary['stats']
            self.assertEqual(len(stats), 4)
            self.assertIn('Group', stats)
            self.assertTrue(all(0 < len(key) <= 120 for key in stats))
            keys = {entry['sum']: key for key, entry in stats.items() if 'sum' in entry}
            self.assertEqual(set(keys), {5, 50, 500})
            if case_no in (1, 3, 4):
              self.assertEqual(keys[500], headers[2])  # retain an existing safe literal key
            # Selecting only part of the table must not change the keys.
            subset = run_summary([1, 3])
            self.assertEqual(subset['stats'], {keys[total]: stats[keys[total]] for total in (5, 500)})
            for group, totals in [('X', (2, 200)), ('Y', (3, 300))]:
              group_stats = subset['groups'][group]['stats']
              self.assertEqual(group_stats, {key: summary['groups'][group]['stats'][key]
                                             for key in (keys[5], keys[500])})
              self.assertEqual([group_stats[keys[5]]['sum'], group_stats[keys[500]]['sum']], list(totals))

  def test_ambiguous_header_selector_does_not_choose_the_first_match(self):
    with tempfile.TemporaryDirectory() as tmp:
      src, out = Path(tmp) / 'values.csv', Path(tmp) / 'sorted.csv'
      src.write_text('Item,Value,Value\nX,2,100\nY,3,200\n', encoding='utf-8')
      for name in ('Value', 'value'):
        for op, options in [('sort', {'column': name}), ('summarize', {'columns': name}),
                            ('summarize', {'groupBy': name})]:
          with self.subTest(name=name, op=op):
            out.unlink(missing_ok=True)
            with self.assertRaises(DocumentToolError) as err:
              sheet.run(op, [src], out if op == 'sort' else None, options)
            self.assertEqual(err.exception.code, 'INVALID_OPTIONS')
      self.assertFalse(out.exists())
      src.write_text('Item,Value,VALUE\nX,2,100\n', encoding='utf-8')
      self.assertEqual(sheet.run('summarize', [src], None, {'columns': 'VALUE'})['preview']['stats']['VALUE']['sum'], 100)
      with self.assertRaises(DocumentToolError):
        sheet.run('summarize', [src], None, {'columns': 'value'})

      # A literal header that looks like a coordinate is still a name.
      src.write_text('Item,B,B\nX,2,100\n', encoding='utf-8')
      with self.assertRaises(DocumentToolError):
        sheet.run('summarize', [src], None, {'columns': 'B'})
      stats = sheet.run('summarize', [src], None, {'columns': [2, 3]})['preview']['stats']
      self.assertEqual({key: value['sum'] for key, value in stats.items()}, {'B [B]': 2, 'B [C]': 100})

  def test_csv_highlight_to_xlsx_keeps_preamble_and_header_position(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'ledger.csv'
      dest = Path(tmp) / 'highlighted.xlsx'
      original = 'Ledger,"Q1, branch"\nRegion,São Paulo\nStatus,Label\nlate,beta\nok,gamma\n'
      src.write_text(original, encoding='utf-8')
      result = sheet.run('highlight', [src], dest, {
        'headerRow': 3, 'column': 'Status', 'op': 'eq', 'value': 'late',
      })
      self.assertEqual(result['preview']['highlightedRows'], 1)
      self.assertEqual(src.read_text(encoding='utf-8'), original)
      wb = openpyxl.load_workbook(dest)
      try:
        ws = wb.active
        self.assertEqual(list(ws.values), [
          ('Ledger', 'Q1, branch'), ('Region', 'São Paulo'),
          ('Status', 'Label'), ('late', 'beta'), ('ok', 'gamma'),
        ])
        self.assertEqual(ws['A4'].fill.patternType, 'solid')
        self.assertIsNone(ws['A5'].fill.patternType)
        self.assertIsNone(ws['A1'].fill.patternType)
      finally:
        wb.close()

  def test_500_rows_sort_highlight_linkage_and_styles(self):
    with tempfile.TemporaryDirectory() as tmp:
      tmp_dir = Path(tmp)
      src = tmp_dir / 'orders-500.xlsx'
      sorted_out = tmp_dir / 'orders-500-sorted.xlsx'
      highlighted_out = tmp_dir / 'orders-500-highlighted.xlsx'

      expected_by_id = _create_500_row_workbook(src)
      orig_hash = _sha256(src)

      # 1. Inspect before edits
      insp = sheet.run('inspect', [src], None, {'sheet': '采购明细', 'maxRows': 10})
      self.assertEqual(insp['preview']['totalRows'], 501)  # 500 data + 1 footer
      self.assertEqual(insp['preview']['headers'][1], '供应商 · Vendor')
      self.assertGreaterEqual(insp['preview']['formulaCount'], 500)

      # 2. Sort 500 data rows (A1:I501) by 单价 desc, 编号 asc while keeping footer row 502 intact
      sort_res = sheet.run(
        'sort',
        [src],
        sorted_out,
        {
          'sheet': '采购明细',
          'range': 'A1:I501',
          'by': [{'column': '单价', 'order': 'desc'}, {'column': '编号', 'order': 'asc'}],
        },
      )
      self.assertEqual(sort_res['preview']['rowCount'], 500)
      self.assertEqual(_sha256(src), orig_hash, 'Source workbook must remain untouched')

      # Reopen sorted workbook and verify ordering, row linkage, translated formulas, and styles
      wb_sorted = openpyxl.load_workbook(sorted_out, data_only=False)
      try:
        ws = wb_sorted['采购明细']
        self.assertEqual(ws['A1'].fill.fgColor.rgb, 'FF123D32')
        self.assertTrue(ws['A1'].font.bold)
        self.assertEqual(ws.column_dimensions['B'].width, 22)

        prev_key = None
        seen_ids = set()
        for r in range(2, 502):
          item_id = ws.cell(row=r, column=1).value
          seen_ids.add(item_id)
          exp = expected_by_id[item_id]

          # Row linkage verification across every column
          self.assertEqual(ws.cell(row=r, column=2).value, exp['vendor'])
          self.assertEqual(ws.cell(row=r, column=3).value, exp['region'])
          self.assertEqual(ws.cell(row=r, column=4).value, exp['unit_price'])
          self.assertEqual(ws.cell(row=r, column=5).value, exp['qty'])
          self.assertEqual(ws.cell(row=r, column=6).value, exp['shipping'])
          self.assertEqual(ws.cell(row=r, column=7).value, f'=D{r}*E{r}+F{r}')
          self.assertEqual(ws.cell(row=r, column=8).value, exp['status'])
          self.assertEqual(ws.cell(row=r, column=9).value, exp['note'])

          # Style & row-height preservation per moved row
          self.assertEqual(ws.cell(row=r, column=4).number_format, '#,##0.00')
          self.assertEqual(ws.cell(row=r, column=2).font.name, exp['font_name'])
          self.assertAlmostEqual(ws.row_dimensions[r].height, exp['row_height'], places=2)
          if exp['fill_fg']:
            self.assertEqual(ws.cell(row=r, column=1).fill.fgColor.rgb, exp['fill_fg'])

          cur_key = (-exp['unit_price'], item_id)
          if prev_key is not None:
            self.assertLessEqual(prev_key, cur_key)
          prev_key = cur_key

        self.assertEqual(len(seen_ids), 500)

        # Untouched footer row 502 & untouched second sheet
        self.assertEqual(ws['A502'].value, '合计')
        self.assertEqual(ws['D502'].value, '=AVERAGE(D2:D501)')
        self.assertEqual(ws['G502'].value, '=SUM(G2:G501)')
        ws2 = wb_sorted['说明与配置']
        self.assertEqual(ws2['B2'].value, '=B1*100')
        self.assertEqual(ws2['B1'].number_format, '0.00%')
        self.assertEqual(ws2['A1'].fill.fgColor.rgb, 'FFE0F2FE')
      finally:
        wb_sorted.close()

      # 3. Highlight anomalies on sorted 500-row workbook (cell scope for overdue + row scope for price >= 500)
      hl_res = sheet.run(
        'highlight',
        [sorted_out],
        highlighted_out,
        {
          'sheet': '采购明细',
          'range': 'A1:I501',
          'rules': [
            {'column': '单价', 'op': 'gte', 'value': 500, 'color': '#FEF3C7', 'fontColor': '#92400E', 'scope': 'row'},
            {'column': '状态', 'rule': 'overdue', 'color': '#FDE2E2', 'fontColor': '#991B1B', 'scope': 'cell'},
          ],
        },
      )
      self.assertGreater(hl_res['preview']['highlightedRows'], 20)

      # Reopen highlighted workbook and verify coloring, untouched styles, and formulas
      wb_hl = openpyxl.load_workbook(highlighted_out, data_only=False)
      try:
        ws = wb_hl['采购明细']
        overdue_checked = 0
        high_price_checked = 0
        untouched_checked = 0
        for r in range(2, 502):
          item_id = ws.cell(row=r, column=1).value
          exp = expected_by_id[item_id]
          is_overdue = exp['status'] in ('逾期', '异常')
          is_high = exp['unit_price'] >= 500

          # Formula and number format still intact on every row
          self.assertEqual(ws.cell(row=r, column=7).value, f'=D{r}*E{r}+F{r}')
          self.assertEqual(ws.cell(row=r, column=4).number_format, '#,##0.00')
          self.assertEqual(ws.cell(row=r, column=2).font.name, exp['font_name'])

          if is_overdue:
            self.assertEqual(ws.cell(row=r, column=8).fill.fgColor.rgb, 'FFFDE2E2')
            self.assertEqual(ws.cell(row=r, column=8).font.color.rgb, 'FF991B1B')
            overdue_checked += 1
          elif is_high:
            self.assertEqual(ws.cell(row=r, column=1).fill.fgColor.rgb, 'FFFEF3C7')
            self.assertEqual(ws.cell(row=r, column=4).fill.fgColor.rgb, 'FFFEF3C7')
            high_price_checked += 1
          else:
            if exp['fill_fg']:
              self.assertEqual(ws.cell(row=r, column=8).fill.fgColor.rgb, exp['fill_fg'])
            else:
              self.assertNotEqual(ws.cell(row=r, column=8).fill.fgColor.rgb, 'FFFDE2E2')
            untouched_checked += 1

        self.assertGreaterEqual(overdue_checked, 25)
        self.assertGreaterEqual(high_price_checked, 1)
        self.assertGreaterEqual(untouched_checked, 400)
        self.assertEqual(ws['G502'].value, '=SUM(G2:G501)')
      finally:
        wb_hl.close()

      # 4. Read-only summarize with groupBy on 500 data rows
      sum_res = sheet.run(
        'summarize',
        [highlighted_out],
        None,
        {'sheet': '采购明细', 'range': 'A1:I501', 'columns': ['单价', '数量', '运费'], 'groupBy': '区域'},
      )
      self.assertEqual(sum_res['preview']['totalRows'], 500)
      self.assertEqual(len(sum_res['preview']['groups']), 4)
      expected_unit_sum = sum(v['unit_price'] for v in expected_by_id.values())
      self.assertEqual(sum_res['preview']['stats']['单价']['sum'], expected_unit_sum)

  def test_quotes_8_kits_selects_cedar_387(self):
    with tempfile.TemporaryDirectory() as tmp:
      tmp_dir = Path(tmp)
      out_en = tmp_dir / 'quotes-en-eval.xlsx'
      out_zh = tmp_dir / 'quotes-zh-eval.xlsx'
      out_via_fill = tmp_dir / 'quotes-via-fill.xlsx'

      # 1. English fixture matching tools/fixtures/quotes.html: 8 kits, <= 2 days, budget <= 400 -> Cedar 387
      res = sheet.run(
        'quotes',
        [FIXTURES_DIR / 'quotes-en.csv'],
        out_en,
        {'quantity': 8, 'maxLeadTime': 2, 'budget': 400, 'targetSheet': '报价评估'},
      )
      winner = res['preview']['winner']
      self.assertIsNotNone(winner)
      self.assertEqual(winner['vendor'], 'Cedar')
      self.assertEqual(winner['total'], 387)
      self.assertEqual(res['preview']['qualifiedCount'], 1)
      self.assertEqual(res['preview']['totalQuotes'], 4)

      # Reopen generated workbook and verify worksheet contents, formulas, and highlight fills
      wb = openpyxl.load_workbook(out_en, data_only=False)
      try:
        self.assertIn('报价评估', wb.sheetnames)
        ws = wb['报价评估']
        self.assertEqual(ws['A2'].value, 'Cedar')
        self.assertEqual(ws['B2'].value, 45)
        self.assertEqual(ws['C2'].value, 8)
        self.assertEqual(ws['D2'].value, 27)
        self.assertEqual(ws['E2'].value, '=B2*C2+D2')
        self.assertEqual(ws['F2'].value, 2)
        self.assertEqual(ws['G2'].value, '符合条件')
        self.assertEqual(ws['A2'].fill.fgColor.rgb, 'FFDCFCE7')
        # Disqualified rows (Oak, Pine, Juniper) are highlighted red
        for r in range(3, 6):
          self.assertEqual(ws.cell(row=r, column=1).fill.fgColor.rgb, 'FFFDE2E2')
        self.assertEqual(ws['B7'].value, 'Cedar')
        self.assertEqual(ws['B8'].value, '=E2')
        self.assertIn('387', ws['B9'].value)
        self.assertEqual(ws['B10'].value, '=MIN(E2:E5)')
      finally:
        wb.close()

      # 2. Chinese + Unicode header fixture without explicit budget cap (lead time <= 2 days alone still picks Cedar 387)
      res_zh = sheet.run(
        'quotes',
        [FIXTURES_DIR / 'quotes-zh.csv'],
        out_zh,
        {'quantity': 8, 'maxLeadTime': 2},
      )
      self.assertEqual(res_zh['preview']['winner']['vendor'], 'Cedar')
      self.assertEqual(res_zh['preview']['winner']['total'], 387)
      self.assertEqual(res_zh['preview']['qualifiedCount'], 3)  # Cedar 387, Pine 424, Juniper 434

      # 3. Reachable via 17's manifest operations: fill(rule='quotes') and summarize(quote={...})
      res_fill = sheet.run(
        'fill',
        [FIXTURES_DIR / 'quotes-en.csv'],
        out_via_fill,
        {'rule': 'quotes', 'quantity': 8, 'maxLeadTime': 2, 'budget': 400},
      )
      self.assertEqual(res_fill['preview']['winner']['vendor'], 'Cedar')
      self.assertEqual(res_fill['preview']['winner']['total'], 387)

      res_sum = sheet.run(
        'summarize',
        [FIXTURES_DIR / 'quotes-en.csv'],
        None,
        {'quote': {'quantity': 8, 'maxLeadTime': 2, 'budget': 400}},
      )
      self.assertEqual(res_sum['preview']['quoteEvaluation']['winner']['vendor'], 'Cedar')
      self.assertEqual(res_sum['preview']['quoteEvaluation']['winner']['total'], 387)

  def test_stops_on_unmaintainable_formulas_and_merges(self):
    with tempfile.TemporaryDirectory() as tmp:
      tmp_dir = Path(tmp)

      # Case 1: Cross-row running balance formula inside sorted range
      f_cross = tmp_dir / 'cross-row.xlsx'
      wb = openpyxl.Workbook()
      ws = wb.active
      ws.append(['项目', '金额', '累计'])
      ws.append(['A', 100, '=B2'])
      ws.append(['B', 50, '=C2+B3'])
      wb.save(f_cross)
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('sort', [f_cross], tmp_dir / 'out1.xlsx', {'column': '金额'})
      self.assertEqual(ctx.exception.code, 'UNMAINTAINABLE_FORMULA')
      self.assertFalse((tmp_dir / 'out1.xlsx').exists())

      # Case 2: Cross-sheet single-cell reference into sorted table
      f_ref = tmp_dir / 'cross-sheet.xlsx'
      wb = openpyxl.Workbook()
      ws = wb.active
      ws.title = '数据'
      ws.append(['名称', '价格'])
      ws.append(['甲', 30])
      ws.append(['乙', 10])
      ws2 = wb.create_sheet('引用')
      ws2['A1'] = '=数据!B2*2'
      wb.save(f_ref)
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('sort', [f_ref], tmp_dir / 'out2.xlsx', {'sheet': '数据', 'column': '价格'})
      self.assertEqual(ctx.exception.code, 'UNMAINTAINABLE_FORMULA')

      # Case 3: Dynamic OFFSET / INDIRECT formula
      f_dyn = tmp_dir / 'dynamic.xlsx'
      wb = openpyxl.Workbook()
      ws = wb.active
      ws.append(['名称', '值', '动态'])
      ws.append(['X', 20, '=OFFSET(B2,0,0)'])
      ws.append(['Y', 10, '=INDIRECT("B3")'])
      wb.save(f_dyn)
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('sort', [f_dyn], tmp_dir / 'out3.xlsx', {'column': '值'})
      self.assertEqual(ctx.exception.code, 'UNMAINTAINABLE_FORMULA')

      # Case 4: ArrayFormula
      f_arr = tmp_dir / 'array.xlsx'
      wb = openpyxl.Workbook()
      ws = wb.active
      ws.append(['名称', '值', '数组'])
      ws.append(['X', 20, None])
      ws.append(['Y', 10, None])
      ws['C2'] = ArrayFormula('C2:C3', '=B2:B3*2')
      wb.save(f_arr)
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('sort', [f_arr], tmp_dir / 'out4.xlsx', {'column': '值'})
      self.assertEqual(ctx.exception.code, 'UNMAINTAINABLE_FORMULA')

      # Case 5: Merged cells overlapping sorted rows
      f_merge = tmp_dir / 'merged.xlsx'
      wb = openpyxl.Workbook()
      ws = wb.active
      ws.append(['分组', '价格'])
      ws.append(['G1', 30])
      ws.append(['G1', 10])
      ws.merge_cells('A2:A3')
      wb.save(f_merge)
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('sort', [f_merge], tmp_dir / 'out5.xlsx', {'column': '价格'})
      self.assertEqual(ctx.exception.code, 'UNMAINTAINABLE_LAYOUT')

      # Case 6: Sorting by uncached formula column stops instead of sorting by None/formula text
      f_uncached = tmp_dir / 'uncached.xlsx'
      wb = openpyxl.Workbook()
      ws = wb.active
      ws.append(['名称', '单价', '总价'])
      ws.append(['A', 30, '=B2*2'])
      ws.append(['B', 10, '=B3*2'])
      wb.save(f_uncached)
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('sort', [f_uncached], tmp_dir / 'out6.xlsx', {'column': '总价'})
      self.assertEqual(ctx.exception.code, 'UNMAINTAINABLE_FORMULA')

  def test_macro_workbook_blocked_on_write_and_warned_on_inspect(self):
    with tempfile.TemporaryDirectory() as tmp:
      tmp_dir = Path(tmp)
      base_xlsx = tmp_dir / 'base.xlsx'
      macro_xlsm = tmp_dir / 'macro.xlsm'
      disguised_xlsx = tmp_dir / 'disguised.xlsx'

      wb = openpyxl.Workbook()
      ws = wb.active
      ws.append(['供应商', '单价'])
      ws.append(['Cedar', 45])
      wb.save(base_xlsx)

      # Inject vbaProject.bin into both .xlsm and disguised .xlsx
      for dest in (macro_xlsm, disguised_xlsx):
        with zipfile.ZipFile(base_xlsx, 'r') as zin, zipfile.ZipFile(dest, 'w') as zout:
          for item in zin.infolist():
            zout.writestr(item, zin.read(item.filename))
          zout.writestr('xl/vbaProject.bin', b'fake-vba-macro-payload')

      # Read-only inspect succeeds with explicit macro warning
      insp = sheet.run('inspect', [macro_xlsm], None, {})
      self.assertTrue(insp['preview']['safety']['hasMacros'])
      self.assertTrue(any('宏' in w for w in insp['warnings']))

      # Write operations MUST stop with MACRO_BLOCKED on both .xlsm and disguised .xlsx
      for bad_file in (macro_xlsm, disguised_xlsx):
        out_path = tmp_dir / f'{bad_file.stem}-out.xlsx'
        with self.assertRaises(DocumentToolError) as ctx:
          sheet.run('sort', [bad_file], out_path, {'column': '单价'})
        self.assertEqual(ctx.exception.code, 'MACRO_BLOCKED')
        self.assertFalse(out_path.exists())

  def test_external_text_never_treated_as_formula(self):
    with tempfile.TemporaryDirectory() as tmp:
      tmp_dir = Path(tmp)
      out_xlsx = tmp_dir / 'safe-write.xlsx'
      out_csv = tmp_dir / 'safe-write.csv'

      payload_rows = [
        ['=SUM(1,2)', '=CMD|\' /C calc\'!A0', '+1+1', '@SUM(A1:A2)', -42.5],
        ['  =HYPERLINK("http://evil")', '-10+20', '普通文本', '中文 · Café', 100],
      ]
      res = sheet.run(
        'write',
        [],
        out_xlsx,
        {'headers': ['列1', '列2', '列3', '列4', '数值'], 'rows': payload_rows},
      )
      self.assertTrue(any('纯文本' in w for w in res['warnings']))

      wb = openpyxl.load_workbook(out_xlsx, data_only=False)
      try:
        ws = wb.active
        for coord, expected_text in (
          ('A2', '=SUM(1,2)'),
          ('B2', "=CMD|' /C calc'!A0"),
          ('C2', '+1+1'),
          ('D2', '@SUM(A1:A2)'),
          ('A3', '  =HYPERLINK("http://evil")'),
          ('B3', '-10+20'),
        ):
          cell = ws[coord]
          self.assertEqual(cell.value, expected_text)
          self.assertEqual(cell.data_type, 's', f'{coord} must be literal string, not formula')
          self.assertTrue(cell.quotePrefix, f'{coord} must set quotePrefix=True')
        # Legitimate negative float stays numeric
        self.assertEqual(ws['E2'].value, -42.5)
        self.assertEqual(ws['E2'].data_type, 'n')
      finally:
        wb.close()

      # CSV output neutralizes formula-like text with leading single quote, keeps -42.5 numeric
      csv_res = sheet.run(
        'write',
        [],
        out_csv,
        {'headers': ['公式文本', '负数'], 'rows': [['=1+1', -42.5]]},
      )
      self.assertTrue(any('单引号' in w for w in csv_res['warnings']))
      csv_text = out_csv.read_text(encoding='utf-8')
      self.assertIn("'=1+1,-42.5", csv_text)

      # Explicit fill rejects dangerous / external formulas
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('fill', [out_xlsx], tmp_dir / 'bad-formula.xlsx', {'range': 'F2:F2', 'formula': '=WEBSERVICE("https://x")'})
      self.assertEqual(ctx.exception.code, 'UNMAINTAINABLE_FORMULA')

  def test_csv_encoding_reads_western_chinese_and_utf8(self):
    western = [
      'Nome;Ação de inscrição\nJoão;Não\n', 'João\n', 'Nome;Obs\nJoão;•\n', 'Fruta\nMaçã\n', 'maçãs;ações\n',
      'Descrição,Preço\nMaçã,€ 5\n', 'Índice;N.º\n1;2\n', 'Año;Niño\nJosé;Sí\n', '¿Él?;Ñandú\n', 'Café;é\n',
    ]
    chinese = [
      '姓名,单价\n张伟,5\n', '男\n女\n', '是,否\n', 'A股,T恤\n', 'U盘,X光片\n', 'A座B\n', '卡拉OK\n',
      '王喆,朱镕基\n', '镕\n', '序号,备注\n1,无\n', '供应商,运费\n', 'ID,Name\n1,A率B\n', 'a噜b\n', 'a镕b\n', '请aa\n', 'AA览\n', 'AA玢\n', 'a玢b\n', 'a珲b\n',
    ]
    with tempfile.TemporaryDirectory() as tmp:
      tmp_dir = Path(tmp)
      src = tmp_dir / 'data.csv'
      cases = [(t, 'cp1252', 'cp1252') for t in western]
      cases += [(t, enc, 'gb18030') for t in chinese for enc in ('gbk', 'gb18030')]
      cases += [(t, enc, 'utf-8-sig') for t in (western[0], chinese[0]) for enc in ('utf-8', 'utf-8-sig')]
      for text, written_as, expected in cases:
        with self.subTest(text=text, written_as=written_as):
          src.write_bytes(text.encode(written_as))
          # Windows-1252 may be byte-for-byte valid GB18030; specify known encoding.
          requested = 'cp1252' if written_as == 'cp1252' else None
          rows, encoding, _, _ = sheet._read_csv_file(src, requested)
          self.assertEqual(encoding, expected)
          self.assertEqual(rows, [re.split('[;,]', line) for line in text.splitlines()])

      src.write_bytes('Nome;Cidade\nJoão;São Paulo\n'.encode('cp1252'))
      copy_path = tmp_dir / 'copy.csv'
      sheet.run('sort', [src], copy_path, {'column': 'Nome', 'encoding': 'cp1252'})
      self.assertIn('João;São Paulo', copy_path.read_text(encoding='utf-8'))

      # The Euro byte before a space is not valid GB18030, so auto-reading is safe.
      src.write_bytes('Descrição,Preço\nMaçã,€ 5\n'.encode('cp1252'))
      result = sheet.run('inspect', [src], None, {})
      self.assertEqual(result['preview']['encoding'], 'cp1252')
      self.assertEqual(result['preview']['rows'], [['Maçã', '€ 5']])
      auto_copy = tmp_dir / 'auto-copy.csv'
      sheet.run('sort', [src], auto_copy, {'column': 'Preço'})
      self.assertEqual(auto_copy.read_text(encoding='utf-8').splitlines(), ['Descrição,Preço', 'Maçã,€ 5'])

  def test_dual_valid_csv_keeps_chinese_and_allows_explicit_western(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'data.csv'
      original = b'ID,Material\n1,USB\xe9_\n'
      src.write_bytes(original)

      result = sheet.run('inspect', [src], None, {})
      self.assertEqual(result['preview']['encoding'], 'gb18030')
      self.assertEqual(result['preview']['rows'], [['1', 'USB開']])
      self.assertTrue(any('Windows-1252' in warning for warning in result['warnings']))

      auto_copy = Path(tmp) / 'auto.csv'
      result = sheet.run('sort', [src], auto_copy, {'column': 'ID'})
      self.assertEqual(auto_copy.read_text(encoding='utf-8').splitlines(), ['ID,Material', '1,USB開'])
      self.assertTrue(any('Windows-1252' in warning for warning in result['warnings']))

      for encoding, expected in (('gb18030', 'USB開'), ('cp1252', 'USBé_')):
        with self.subTest(encoding=encoding):
          dest = Path(tmp) / f'{encoding}.csv'
          result = sheet.run('sort', [src], dest, {'column': 'ID', 'encoding': encoding})
          self.assertEqual(result['preview']['firstRows'], [['1', expected]])
          self.assertEqual(dest.read_text(encoding='utf-8').splitlines(), ['ID,Material', f'1,{expected}'])
      self.assertEqual(src.read_bytes(), original)

  def test_csv_explicit_encoding_applies_to_readonly_and_rejects_invalid_input(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'data.csv'
      src.write_bytes('ID;Material\n1;USBé_\n'.encode('cp1252'))
      result = sheet.run('filter', [src], None, {
        'encoding': 'windows-1252',
        'filters': [{'column': 'Material', 'op': 'eq', 'value': 'USBé_'}],
      })
      self.assertEqual(result['preview']['rows'], [['1', 'USBé_']])
      for encoding, code in (('utf-8', 'INVALID_INPUT'), ('unknown', 'INVALID_OPTIONS')):
        with self.subTest(encoding=encoding):
          with self.assertRaises(DocumentToolError) as ctx:
            sheet.run('inspect', [src], None, {'encoding': encoding})
          self.assertEqual(ctx.exception.code, code)

  def test_ambiguous_csv_encoding_keeps_gb18030_and_warns(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'data.csv'
      # Bytes that are also valid Windows-1252 capitals: "AÇÃ" and "AÇÃO".
      for data, expected in ((b'A\xc7\xc3\n', 'A敲'), (b'A\xc7\xc3O\n', 'A敲O')):
        src.write_bytes(data)
        rows, encoding, _, warnings = sheet._read_csv_file(src)
        self.assertEqual((rows, encoding), ([[expected]], 'gb18030'))
        self.assertTrue(any('Windows-1252' in w for w in warnings), warnings)

      # A damaged UTF-8 file must not be reread as Windows-1252.
      src.write_bytes('姓名,张伟\n'.encode('utf-8') + b'\xff\n')
      rows, encoding, _, _ = sheet._read_csv_file(src)
      self.assertEqual((rows[0], encoding), (['姓名', '张伟'], 'utf-8-replace'))

  def test_csv_runner_propagates_explicit_encoding_and_reopens_staged_outputs(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      src = base / 'data.csv'
      original = 'Vendor;Unit price;Shipping;Lead time\nUSBé_;5;1;1 day\nOther;10;1;2 days\n'.encode('cp1252')
      src.write_bytes(original)
      rule = {'column': 'Vendor', 'op': 'eq', 'value': 'USBé_'}
      cases = [
        ('inspect', None, {}, lambda p: p['rows'][0][0]),
        ('summarize', None, {'groupBy': 'Vendor'}, lambda p: next(iter(p['groups']))),
        ('filter', None, {'filters': [rule]}, lambda p: p['rows'][0][0]),
        ('sort', '.csv', {'column': 'Unit price'}, None),
        ('filter', '.csv', {'filters': [rule]}, None),
        ('highlight', '.csv', {'rules': [{**rule, 'label': 'marked'}]}, None),
        ('fill', '.xlsx', {'range': 'E2:E3', 'formula': '=B{row}+C{row}'}, None),
        ('write', '.csv', {'appendRows': [['Added', '9', '1', '2 days']]}, None),
        ('quotes', None, {'quantity': 1}, lambda p: p['winner']['vendor']),
        ('quotes', '.xlsx', {'quantity': 1}, None),
        ('fill', '.csv', {'rule': 'quotes', 'quantity': 1}, None),
      ]
      for i, (operation, suffix, options, check) in enumerate(cases):
        with self.subTest(operation=operation, suffix=suffix):
          dest = base / f'out-{i}{suffix}' if suffix else None
          payload = {
            'module': 'sheet', 'operation': operation, 'inputs': [str(src)],
            'output': str(dest) if dest else None, 'options': {'encoding': 'cp1252', **options},
            'tempDir': str(base), 'readOnly': dest is None, 'reopenInspect': True,
          }
          proc = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                                input=json.dumps(payload), text=True, capture_output=True, check=True)
          result = json.loads(proc.stdout)
          self.assertTrue(result['ok'])
          if dest is not None:
            output = result['outputs'][0]
            self.assertTrue(output['verified'])
            self.assertTrue(output['reopened']['checked'])
            preview = output['reopened']['preview']
            self.assertEqual(preview['rows'][0][0], 'USBé_')
            if suffix == '.csv':
              self.assertEqual(output['formatCheck'], 'utf8-ok')
              self.assertEqual(preview['encoding'], 'utf-8-sig')
          else:
            self.assertEqual(check(result['result']['preview']), 'USBé_')
          self.assertEqual(src.read_bytes(), original)

  def test_damaged_utf8_bom_is_not_reinterpreted_as_other_encoding(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'data.csv'
      for i, (invalid, expected) in enumerate(((b'\xff', 'Jose\ufffd'), (b'\xe9_', 'Jose\ufffd_'))):
        with self.subTest(invalid=invalid):
          original = b'\xef\xbb\xbfName,Value\nJose' + invalid + b',9\n'
          src.write_bytes(original)
          result = sheet.run('inspect', [src], None, {})
          self.assertEqual(result['preview']['encoding'], 'utf-8-replace')
          self.assertEqual(result['preview']['headers'], ['Name', 'Value'])
          self.assertEqual(result['preview']['rows'], [[expected, '9']])
          self.assertTrue(any('UTF-8' in warning for warning in result['warnings']))

          staged = Path(tmp) / f'sorted-{i}.csv'
          result = sheet.run('sort', [src], staged, {'column': 'Name'})
          self.assertEqual(staged.read_text(encoding='utf-8').splitlines(), ['Name,Value', f'{expected},9'])
          self.assertTrue(any('UTF-8' in warning for warning in result['warnings']))
          with self.assertRaises(DocumentToolError) as ctx:
            sheet.run('inspect', [src], None, {'encoding': 'utf-8'})
          self.assertEqual(ctx.exception.code, 'INVALID_INPUT')
          self.assertEqual(src.read_bytes(), original)

  def test_cp1252_csv_handles_cr_records_and_quoted_newlines(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'data.csv'
      for sep in ('\r', '\r\n', '\n'):
        with self.subTest(sep=repr(sep)):
          original = f'Nome;Nota{sep}João;"a; ""é""{sep}b"{sep}'.encode('cp1252')
          src.write_bytes(original)
          result = sheet.run('inspect', [src], None, {'encoding': 'windows-1252'})
          self.assertEqual(result['preview']['delimiter'], ';')
          self.assertEqual(result['preview']['rows'], [['João', f'a; "é"{sep}b']])
          self.assertEqual(src.read_bytes(), original)

  def test_csv_delimiter_detection_recovers_from_a_truncated_sample_row(self):
    long_note = 'x' * 4100
    for delimiter in (';', '|', ','):
      for newline in ('\n', '\r\n', '\r'):
        with self.subTest(delimiter=delimiter, newline=repr(newline)), tempfile.TemporaryDirectory() as tmp:
          src, out = Path(tmp) / 'data.csv', Path(tmp) / 'sorted.csv'
          original = newline.join([
            delimiter.join(('Note', 'Amount')),
            delimiter.join(('short', '20')),
            delimiter.join((long_note, '10')),
            '',
          ]).encode('utf-8')
          src.write_bytes(original)

          preview = sheet.run('inspect', [src], None, {})['preview']
          self.assertEqual(preview['delimiter'], delimiter)
          self.assertEqual(preview['headers'], ['Note', 'Amount'])
          self.assertEqual(preview['rows'], [['short', '20'], [long_note, '10']])

          sheet.run('sort', [src], out, {'column': 'Amount'})
          with out.open(encoding='utf-8', newline='') as handle:
            self.assertEqual(list(csv.reader(handle, delimiter=delimiter)), [
              ['Note', 'Amount'], [long_note, '10'], ['short', '20'],
            ])
          self.assertEqual(src.read_bytes(), original)

  def test_csv_delimiter_retry_keeps_commas_across_quoted_newlines(self):
    note = 'one; two\n' + 'x' * 4100
    with tempfile.TemporaryDirectory() as tmp:
      src, out = Path(tmp) / 'data.csv', Path(tmp) / 'sorted.csv'
      # The semicolon in the tag makes the wrong delimiter look consistent by column count alone.
      src.write_bytes(f'Notes; details,Tag\n"{note}",red;blue\nshort,green\n'.encode('utf-8'))
      preview = sheet.run('inspect', [src], None, {})['preview']
      self.assertEqual(preview['headers'], ['Notes; details', 'Tag'])
      sheet.run('sort', [src], out, {'column': 'Tag'})
      with out.open(encoding='utf-8', newline='') as handle:
        self.assertEqual(list(csv.reader(handle)), [['Notes; details', 'Tag'], ['short', 'green'], [note, 'red;blue']])

  def test_csv_delimiter_retry_does_not_split_a_single_column_header(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'data.csv'
      src.write_text('Text; optional\n' + 'x' * 4100 + '\n', encoding='utf-8')
      preview = sheet.run('inspect', [src], None, {})['preview']
      self.assertEqual(preview['headers'], ['Text; optional'])

  def test_decimal_comma_is_decided_per_column(self):
    with tempfile.TemporaryDirectory() as tmp:
      tmp_dir = Path(tmp)
      src = tmp_dir / 'pt.csv'
      src.write_text('Item;Valor;Taxa\nA;R$ 1.200,00;12,5%\nB;99,90 €;5%\nC;500;100%\nD;1.234;1%\n', encoding='utf-8')

      stats = sheet.run('summarize', [src], None, {})['preview']['stats']
      self.assertEqual(stats['Valor']['sum'], 3033.9)
      self.assertEqual(stats['Taxa']['sum'], 1.185)

      sorted_res = sheet.run('sort', [src], tmp_dir / 'sorted.csv', {'column': 'Valor'})
      self.assertEqual([r[0] for r in sorted_res['preview']['firstRows']], ['B', 'C', 'A', 'D'])

      for rule in ({'rule': '> 1.000,50'}, {'op': 'between', 'value': ['1.000,00', 1300]}):
        res = sheet.run('filter', [src], None, {'filters': [{'column': 'Valor', **rule}]})
        self.assertEqual([r[0] for r in res['preview']['rows']], ['A', 'D'])

      flagged = tmp_dir / 'flagged.xlsx'
      hl = sheet.run('highlight', [src], flagged, {'column': 'Valor', 'rule': '< 100'})
      self.assertEqual([m['cell'] for m in hl['preview']['samples']], ['B3'])

      quotes = tmp_dir / 'cotacao.csv'
      quotes.write_text('Vendor;Unit price;Quantity;Shipping\nA;1.100,00;1;9,90\nB;999,90;1;150\n', encoding='utf-8')
      ev = sheet.run('quotes', [quotes], None, {'budget': '1.120,00'})['preview']
      self.assertEqual((ev['winner']['vendor'], ev['winner']['total'], ev['qualifiedCount']), ('A', 1109.9, 1))

  def test_numbers_without_comma_evidence_keep_current_reading(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'en.csv'
      src.write_text('A,B,C\n"12,500",1.234,"1,200.50"\n500,2,"3,000"\n', encoding='utf-8')

      res = sheet.run('summarize', [src], None, {})

      stats = res['preview']['stats']
      self.assertEqual([stats[c]['sum'] for c in 'ABC'], [13000, 3.234, 4200.5])
      self.assertEqual(len(res['warnings']), 2)
      self.assertTrue(all('numberStyles' in w for w in res['warnings']))
      explicit = sheet.run('summarize', [src], None, {'numberStyles': {'1': 'dot', '2': 'dot'}})
      self.assertEqual(explicit['preview']['stats'], stats)
      self.assertEqual(explicit['warnings'], [])

  def test_contradictory_or_unreadable_numbers_warn_instead_of_guessing(self):
    with tempfile.TemporaryDirectory() as tmp:
      tmp_dir = Path(tmp)
      src = tmp_dir / 'mixed.csv'
      src.write_text('Misto;Ruim\n1.200,00;99,90\n1,200.00;1,2,3\n500;n/a\n', encoding='utf-8')

      res = sheet.run('summarize', [src], None, {})

      self.assertNotIn('sum', res['preview']['stats']['Misto'])
      self.assertEqual(res['preview']['stats']['Ruim']['sum'], 99.9)
      self.assertTrue(any('Misto' in w and '矛盾' in w for w in res['warnings']), res['warnings'])
      self.assertTrue(any('Ruim' in w and '1,2,3' in w for w in res['warnings']), res['warnings'])

      quotes = tmp_dir / 'quotes.csv'
      quotes.write_text('Vendor;Unit price;Shipping\nA;10,00;1.50\nB;12,00;2,50\n', encoding='utf-8')
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('quotes', [quotes], None, {})
      self.assertEqual(ctx.exception.code, 'INVALID_INPUT')

  def test_space_thousands_real_currency_and_unreadable_values(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'data.csv'

      def run(text, operation='summarize', options=None):
        src.write_text(text, encoding='utf-8')
        return sheet.run(operation, [src], None, options or {})

      for space in (' ', '\u00a0', '\u202f'):
        ev = run(f'Vendor;Unit price;Shipping\nA;10,00;1{space}234,56\nB;20,00;0\n', 'quotes')['preview']
        self.assertEqual((ev['winner']['vendor'], ev['ranked'][1]['total']), ('B', 1244.56))
      self.assertEqual(run('V\n"1,25"\n"1 234,56"\n')['preview']['stats']['V']['sum'], 1235.81)
      self.assertEqual(run('V\nR$ 1.500\nR$ 500\n')['preview']['stats']['V']['sum'], 2000)
      for bad in ('-R$ 5', "1'000", '1 23'):
        res = run(f'V\n10\n{bad}\n')
        self.assertTrue(any(bad in w for w in res['warnings']), (bad, res['warnings']))

      for column, cell in (('Shipping', "1'000"), ('Quantity', '1 23')):
        with self.subTest(cell=cell), self.assertRaises(DocumentToolError) as ctx:
          run(f'Vendor;Unit price;{column}\nA;10;{cell}\n', 'quotes')
        self.assertEqual(ctx.exception.code, 'INVALID_INPUT')
      for free in ('free', '免费', '包邮', '免运费', '', '-', 'n/a'):
        ev = run(f'Vendor;Unit price;Shipping\nA;10;{free}\n', 'quotes')['preview']
        self.assertEqual(ev['winner']['total'], 10)
      res = run('Vendor;Unit price;Shipping\nA;10;a combinar\n', 'quotes')
      self.assertTrue(any('a combinar' in w for w in res['warnings']), res['warnings'])
      self.assertEqual(run('Vendor;Unit price;Shipping\nA;10;-\n', 'quotes')['warnings'], [])

  def test_quotes_fixed_quantity_ignores_invalid_row_quantity(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'quotes.csv'
      src.write_text('Vendor;Unit price;Quantity\nA;10;box of 6\nB;12;box of 2\n', encoding='utf-8')

      result = sheet.run('quotes', [src], None, {'quantity': 3, 'useRowQuantity': False})
      winner = result['preview']['winner']
      self.assertEqual((winner['vendor'], winner['quantity'], winner['total']), ('A', 3, 30))
      self.assertEqual(result['warnings'], [])

      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('quotes', [src], None, {'quantity': 3, 'useRowQuantity': True})
      self.assertEqual(ctx.exception.code, 'INVALID_INPUT')

  def test_currency_symbol_does_not_override_decimal_evidence(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'data.csv'
      for values, expected, numeric_count in (
        ('R$ 12.50\nR$ 13.50\n', 26, 2),
        ('R$ 20\n12.50\n', 32.5, 2),
        ('100.00\n"R$ 1,2,3"\n', 100, 1),
        ('R$ 1.500\nR$ 500\n', 2000, 2),
      ):
        with self.subTest(values=values):
          src.write_text('Valor\n' + values, encoding='utf-8')
          result = sheet.run('summarize', [src], None, {})
          stats = result['preview']['stats']['Valor']
          self.assertEqual(stats['numericCount'], numeric_count)
          self.assertEqual(stats['sum'], expected)
          if numeric_count == 1:
            self.assertTrue(any('R$ 1,2,3' in warning for warning in result['warnings']))

  def test_quotes_fixed_quantity_is_independent_of_ignored_column_format(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'quotes.csv'
      for row_value in ('1,2', '1.2'):
        with self.subTest(row_value=row_value):
          src.write_text(f'Vendor;Unit price;Quantity\nA;10;{row_value}\n', encoding='utf-8')
          for value in ('1.250', '1,250'):
            with self.assertRaises(DocumentToolError) as ctx:
              sheet.run('quotes', [src], None, {'quantity': value, 'useRowQuantity': False})
            self.assertEqual(ctx.exception.code, 'INVALID_OPTIONS')
          for value in (1.25, '1,25', '1.25'):
            result = sheet.run('quotes', [src], None, {'quantity': value, 'useRowQuantity': False})
            winner = result['preview']['winner']
            self.assertEqual((winner['quantity'], winner['total']), (1.25, 12.5))

  def test_quotes_decimal_comma_lead_time_and_limit(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'quotes.csv'
      src.write_text('Vendor;Unit price;Lead time\nA;10,00;3 days\nB;20,00;1,5 days\n',
                     encoding='utf-8')
      for limit in ('1,5 days', 2):
        with self.subTest(limit=limit):
          result = sheet.run('quotes', [src], None, {'maxLeadTime': limit})
          preview = result['preview']
          self.assertEqual(preview['qualifiedCount'], 1)
          self.assertEqual((preview['winner']['vendor'], preview['winner']['leadTimeDays']), ('B', 1.5))
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('quotes', [src], None, {'maxLeadTime': '1,2,3 days'})
      self.assertEqual(ctx.exception.code, 'INVALID_OPTIONS')

  def test_csv_write_rejects_invalid_rows_before_mutating_any_output(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      src = base / 'input.csv'
      src.write_text('Name,Amount\nAlpha,10\nBeta,20\n', encoding='utf-8')
      digest = _sha256(src)
      invalid = [
        {'cell': 'B0'}, {'cell': '$B$0'}, {'row': 0, 'column': 'Amount'},
        {'row': '-1', 'column': 'Amount'}, {'row': -2, 'column': 'Amount'},
        {'row': False, 'column': 'Amount'}, {'row': True, 'column': 'Amount'},
        {'row': 1.5, 'column': 'Amount'}, {'row': 'oops', 'column': 'Amount'},
      ]
      for i, update in enumerate(invalid):
        with self.subTest(update=update):
          output = base / f'rejected-{i}.csv'
          payload = {'module': 'sheet', 'operation': 'write', 'inputs': [str(src)],
                     'output': str(output), 'tempDir': str(base),
                     'options': {'cells': [{'cell': 'B2', 'value': 100}, {**update, 'value': 999}]}}
          p = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                             input=json.dumps(payload), text=True, capture_output=True)
          result = json.loads(p.stdout)
          self.assertEqual(p.returncode, 1)
          self.assertEqual(result['error']['code'], 'INVALID_OPTIONS')
          self.assertFalse(output.exists())
          self.assertEqual(_sha256(src), digest)

      output = base / 'valid.csv'
      sheet.run('write', [src], output, {'cells': [
        {'row': '2', 'column': 'Amount', 'value': 11}, {'cell': 'B3', 'value': 21},
        {'row': 4, 'column': 'Name', 'value': 'Gamma'}, {'cell': 'B4', 'value': 31},
      ]})
      self.assertEqual(output.read_text(encoding='utf-8-sig').splitlines(),
                       ['Name,Amount','Alpha,11','Beta,21','Gamma,31'])
      self.assertEqual(_sha256(src), digest)

  def test_caller_numbers_keep_their_own_format(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'data.csv'

      def run(text, operation, options):
        src.write_text(text, encoding='utf-8')
        return sheet.run(operation, [src], None, options)

      for text, budget, qualified in (('10.00\nB,20.00', '9,50', 0), ('2000', '1.500,00', 0), ('1400', 'R$ 1.500', 1)):
        ev = run(f'Vendor,Unit price\nA,{text}\n', 'quotes', {'budget': budget})['preview']
        self.assertEqual(ev['qualifiedCount'], qualified, budget)
        self.assertEqual(ev['constraints']['budget'], 9.5 if budget == '9,50' else 1500)
      for name in ('budget', 'quantity'):
        with self.subTest(name=name), self.assertRaises(DocumentToolError) as ctx:
          run('Vendor,Unit price\nA,10\n', 'quotes', {name: 'abc'})
        self.assertEqual(ctx.exception.code, 'INVALID_OPTIONS')

      for data, value, matched in (('10.00\n5', '9,50', 1), ('2000\n1000', '1.500,00', 1)):
        res = run(f'V\n{data}\n', 'filter', {'filters': [{'column': 'V', 'op': 'gt', 'value': value}]})
        self.assertEqual(res['preview']['matchedRows'], matched, value)
      res = run('V\n9.5\n5\n', 'filter', {'filters': [{'column': 'V', 'op': 'eq', 'value': '9,50'}]})
      self.assertEqual(res['preview']['matchedRows'], 1)

  def test_numeric_filters_compare_exact_values_consistently(self):
    with tempfile.TemporaryDirectory() as tmp:
      d = Path(tmp)
      src = d / 'invoices.csv'
      src.write_text('Invoice,Label\n1000000000,exact\n1000000001,next\n1000000100,other\n', encoding='utf-8')
      for op, expected in [('eq', ['exact']), ('gt', ['next', 'other']), ('ne', ['next', 'other']),
                           ('gte', ['exact','next','other']), ('lt', []), ('lte', ['exact']),
                           ('between', ['exact'])]:
        with self.subTest(op=op):
          target = [1000000000, 1000000000] if op == 'between' else 1000000000
          options = {'filters': [{'column': 'Invoice', 'op': op, 'value': target}]}
          out = d / f'{op}.csv'
          sheet.run('filter', [src], out, options)
          with out.open(newline='', encoding='utf-8') as f:
            self.assertEqual([row[1] for row in list(csv.reader(f))[1:]], expected)
      # Decimal text can represent adjacent integers beyond double precision.
      src.write_text('Invoice\n9007199254740992\n9007199254740993\n', encoding='utf-8')
      for op, expected in [('eq', ['9007199254740992']), ('gt', ['9007199254740993'])]:
        options = {'filters': [{'column': 'Invoice', 'op': op, 'value': '9007199254740992'}]}
        self.assertEqual(sheet.run('filter', [src], None, options)['preview']['rows'], [[v] for v in expected])
      for left, right in [('0,3', 0.3), ('12,5%', 0.125), ('R$ 1.234,56', '1234.56'), ('1,50', '1.5'),
                          ('ALPHA', 'alpha'), (1.2, '1.20')]:
        with self.subTest(left=left, right=right):
          ctx = {'style': 'comma'}
          self.assertTrue(sheet._match_condition(left, {'op': 'eq', 'value': right}, ctx))
          self.assertFalse(sheet._match_condition(left, {'op': 'ne', 'value': right}, ctx))
      # A workbook's actual numeric cells use the same comparisons in highlight.
      xlsx, marked = d / 'invoice.xlsx', d / 'marked.xlsx'
      wb = openpyxl.Workbook()
      for row in [('Invoice', 'Label'), (1000000000, 'exact'), (1000000001, 'next')]:
        wb.active.append(row)
      wb.save(xlsx)
      wb.close()
      result = sheet.run('highlight', [xlsx], marked, {'column': 'Invoice', 'rule': '= 1000000000'})
      self.assertEqual(result['preview']['highlightedCells'], 1)
      wb = openpyxl.load_workbook(marked)
      try:
        self.assertEqual(wb.active['A2'].fill.patternType, 'solid')
        self.assertIsNone(wb.active['A3'].fill.patternType)
      finally:
        wb.close()
      # Fractions must not become zero merely because they are small.
      self.assertFalse(sheet._match_condition('0.0000000001', {'op': 'eq', 'value': 0}))
      self.assertTrue(sheet._match_condition('0.0000000001', {'op': 'gt', 'value': 0}))

  def test_numeric_filters_ignore_binary_noise_in_calculated_cells(self):
    with tempfile.TemporaryDirectory() as tmp:
      d = Path(tmp)
      src, out = d / 'totals.xlsx', d / 'copy.xlsx'
      wb = openpyxl.Workbook()
      for row in [('Item', 'Total'), ('a', 4.35 * 100), ('b', 435), ('c', 436)]:
        wb.active.append(row)
      wb.save(src)
      wb.close()
      for op, target, expected in [('eq', 435, ['a', 'b']), ('ne', 435, ['c']), ('lt', 435, []),
                                   ('gte', 435, ['a', 'b', 'c']), ('between', [435, 435], ['a', 'b'])]:
        with self.subTest(op=op):
          options = {'filters': [{'column': 'Total', 'op': op, 'value': target}]}
          self.assertEqual([r[0] for r in sheet.run('filter', [src], None, options)['preview']['rows']], expected)
      options = {'filters': [{'column': 'Total', 'op': 'eq', 'value': 435}]}
      sheet.run('filter', [src], out, options)
      wb = openpyxl.load_workbook(out)
      try:
        self.assertEqual([r[0] for r in list(wb.active.values)[1:]], ['a', 'b'])
      finally:
        wb.close()

  def test_float_cells_keep_distinct_values_in_numeric_filters(self):
    first, second = 1000000000000000.0, 1000000000000001.0
    for value, op, target, expected in [
      (second, 'gt', int(first), True), (second, 'eq', int(second), True), (first, 'eq', int(second), False),
      (1.234567890123456, 'eq', '1.234567890123456', True), (1.234567890123456, 'gt', '1.234567890123456', False),
    ]:
      with self.subTest(value=value, op=op, target=target):
        self.assertEqual(sheet._match_condition(value, {'op': op, 'value': target}), expected)

  def test_ambiguous_filter_threshold_requires_a_number_or_column_style(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'prices.csv'
      src.write_text('Price\n100\n2000\n', encoding='utf-8')

      def matching(op, value, **options):
        rule = {'column': 'Price', 'op': op, 'value': value}
        return sheet.run('filter', [src], None, {'filters': [rule], **options})['preview']['rows']

      for op, value in [('gt', '1.500'), ('eq', '1,500'), ('between', [0, '1.500'])]:
        with self.subTest(op=op), self.assertRaises(DocumentToolError) as ctx:
          matching(op, value)
        self.assertEqual(ctx.exception.code, 'INVALID_OPTIONS')
        self.assertIn('numberStyles', str(ctx.exception))
      self.assertEqual(matching('gt', 1500), [['2000']])
      self.assertEqual(matching('gt', '1.500', numberStyles={'1': 'comma'}), [['2000']])
      self.assertEqual(matching('gt', '1.500', numberStyles={'1': 'dot'}), [['100'], ['2000']])

  def test_readonly_filter_uses_absolute_worksheet_columns_in_selected_range(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      src = base / 'offset.xlsx'
      wb = openpyxl.Workbook()
      ws = wb.active
      ws.title = 'Quotes'
      for row in (['ID', 'Cost', 'Limit'], [1, 100, 5], [2, 5, 100]):
        ws.append(row)
      for row_idx, row in enumerate((['Cost', 'Limit'], [100, 5], [5, 100]), start=4):
        for col_idx, value in enumerate(row, start=27):
          ws.cell(row=row_idx, column=col_idx, value=value)
      wb.save(src)
      wb.close()
      original = _sha256(src)

      for selected, first, second in (
        ('B1:C3', ['B', 2, '2', 'Cost'], ['C', 3, '3', 'Limit']),
        ('Quotes!$AA$4:$AB$6', ['AA', 27, '27', 'Cost'], ['AB', 28, '28', 'Limit']),
      ):
        for column, expected in [(key, [[100, 5]]) for key in first] + [(key, [[5, 100]]) for key in second]:
          with self.subTest(selected=selected, column=column):
            options = {'range': selected, 'filters': [{'column': column, 'op': 'gt', 'value': 50}]}
            filtered = sheet.run('filter', [src], None, options)['preview']
            inspected = sheet.run('inspect', [src], None, options)['preview']
            self.assertEqual(filtered['rows'], expected)
            self.assertEqual(filtered['rows'], inspected['rows'])
            self.assertEqual(filtered['matchedRows'], 1)

      for column in ('A', 1, '1', 'D', 4, '4'):
        with self.subTest(outside=column), self.assertRaises(DocumentToolError) as ctx:
          sheet.run('filter', [src], None, {'range': 'B1:C3', 'filters': [{'column': column, 'op': 'gt', 'value': 50}]})
        self.assertEqual(ctx.exception.code, 'INVALID_OPTIONS')

      headerless = sheet.run('filter', [src], None, {
        'range': 'B2:C3', 'hasHeader': False,
        'filters': [{'column': 2, 'op': 'gt', 'value': 50}],
      })['preview']
      self.assertEqual(headerless['headers'], ['B', 'C'])
      self.assertEqual(headerless['rows'], [[100, 5]])
      self.assertEqual(_sha256(src), original)

  def test_runner_readonly_filter_matches_inspect_and_staged_rows(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      for ext, options, expected in (
        ('.xlsx', {'range': 'B1:C3'}, [[100, 5]]),
        ('.csv', {}, [['1', '100', '5']]),
      ):
        source = base / ('input' + ext)
        rows = [['ID', 'Cost', 'Limit'], [1, 100, 5], [2, 5, 100]]
        if ext == '.xlsx':
          wb = openpyxl.Workbook()
          for row in rows:
            wb.active.append(row)
          wb.save(source)
          wb.close()
        else:
          source.write_text('ID,Cost,Limit\n1,100,5\n2,5,100\n', encoding='utf-8')
        original = _sha256(source)
        opts = {**options, 'filters': [{'column': 'B', 'op': 'gt', 'value': 50}]}
        dest = base / ('filtered' + ext)
        for operation, output in (('inspect', None), ('filter', None), ('filter', dest)):
          with self.subTest(ext=ext, operation=operation, staged=output is not None):
            payload = {
              'module': 'sheet', 'operation': operation, 'inputs': [str(source)],
              'output': str(output) if output else None, 'options': opts,
              'tempDir': str(base), 'readOnly': output is None, 'reopenInspect': True,
            }
            proc = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                                  input=json.dumps(payload), text=True, capture_output=True, check=True)
            result = json.loads(proc.stdout)
            self.assertTrue(result['ok'])
            if output:
              self.assertTrue(result['outputs'][0]['verified'])
              self.assertTrue(result['outputs'][0]['reopened']['checked'])
            self.assertEqual(result['result']['preview']['rows'], expected)
            self.assertEqual(_sha256(source), original)

  def test_filter_preserves_decimal_evidence_for_staged_csv_and_xlsx(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      for suffix in ('.csv', '.xlsx'):
        with self.subTest(suffix=suffix):
          src = base / ('source' + suffix)
          rows = [['Item', 'Valor'], ['A', '1.200,00'], ['B', '99,90'], ['C', '500'], ['D', '1.234']]
          if suffix == '.csv':
            src.write_text('\n'.join(';'.join(row) for row in rows) + '\n', encoding='utf-8')
          else:
            wb = openpyxl.Workbook()
            for row in rows:
              wb.active.append(row)
            wb.save(src)
            wb.close()
          digest = _sha256(src)
          rule = {'column': 'Item', 'op': 'eq', 'value': 'D'}
          options = {'filters': [rule]}
          dest = base / ('filtered' + suffix)
          payload = {
            'module': 'sheet', 'operation': 'filter', 'inputs': [str(src)], 'output': str(dest),
            'options': options, 'tempDir': str(base), 'readOnly': False, 'reopenInspect': True,
          }
          proc = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                                input=json.dumps(payload), text=True, capture_output=True, check=True)
          result = json.loads(proc.stdout)
          self.assertTrue(result['ok'])
          self.assertTrue(result['outputs'][0]['verified'])
          self.assertTrue(result['outputs'][0]['reopened']['checked'])
          self.assertEqual(result['outputs'][0]['reopened']['preview']['rows'][0], ['D', '1.234'])
          preview = result['result']['preview']
          self.assertEqual(preview['numberStyles']['columns'], {'2': 'comma'})
          self.assertEqual(preview['numberStyles']['table']['range'], 'A1:B2')
          self.assertEqual(preview['numberStyles']['table']['headers'], ['Item', 'Valor'])
          self.assertTrue(any('numberStyles' in w and 'Valor' in w for w in result['result']['warnings']))
          self.assertEqual(sheet.run('summarize', [src], None, options)['preview']['stats']['Valor']['sum'], 1234)
          raw = sheet.run('summarize', [dest], None, {})
          self.assertTrue(any('numberStyles' in w and 'Valor' in w for w in raw['warnings']))
          restored = sheet.run('summarize', [dest], None, {'numberStyles': preview['numberStyles']})
          self.assertEqual(restored['preview']['stats']['Valor']['sum'], 1234)
          # Feed the metadata back through the runner, not just the Python entry point.
          payload.update(operation='summarize', inputs=[str(dest)], output=None,
                         options={'numberStyles': preview['numberStyles']}, readOnly=True)
          proc = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                                input=json.dumps(payload), text=True, capture_output=True, check=True)
          restored_from_runner = json.loads(proc.stdout)
          self.assertTrue(restored_from_runner['ok'])
          self.assertEqual(restored_from_runner['result']['preview']['stats']['Valor']['sum'], 1234)
          self.assertEqual(restored_from_runner['result']['warnings'], [])
          payload['options'] = {}
          proc = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                                input=json.dumps(payload), text=True, capture_output=True, check=True)
          unconfirmed = json.loads(proc.stdout)['result']
          self.assertTrue(any('numberStyles' in w for w in unconfirmed['warnings']))
          matched = sheet.run('filter', [dest], None, {'numberStyles': preview['numberStyles'],
            'filters': [{'column': 'Valor', 'op': 'gt', 'value': 1230}]})
          self.assertEqual(matched['preview']['matchedRows'], 1)
          self.assertEqual(_sha256(src), digest)

  def test_staged_number_styles_bind_shifted_xlsx_table(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      src, dest = base / 'source.xlsx', base / 'filtered.xlsx'
      wb = openpyxl.Workbook()
      ws = wb.active
      ws.title = 'Quotes'
      for row in [
        ['ID', 'Unrelated', 'Item', 'Valor'],
        [1, '1.234', 'A', '1.200,00'],
        [2, '2.345', 'D', '1.234'],
      ]:
        ws.append(row)
      wb.save(src)
      wb.close()
      source_hash = _sha256(src)
      payload = {
        'module': 'sheet', 'operation': 'filter', 'inputs': [str(src)], 'output': str(dest),
        'options': {'sheet': 'Quotes', 'range': 'C1:D3', 'filters': [{'column': 'Item', 'op': 'eq', 'value': 'D'}]},
        'tempDir': str(base), 'readOnly': False, 'reopenInspect': True,
      }
      proc = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                            input=json.dumps(payload), text=True, capture_output=True, check=True)
      result = json.loads(proc.stdout)
      self.assertTrue(result['ok'])
      self.assertTrue(result['outputs'][0]['verified'])
      self.assertTrue(result['outputs'][0]['reopened']['checked'])
      preview = result['result']['preview']
      self.assertEqual(preview['range'], 'C1:D2')
      self.assertEqual(preview['headerRow'], 1)
      metadata = preview['numberStyles']
      self.assertEqual(metadata['columns'], {'2': 'comma'})
      self.assertEqual(metadata['table'], {
        'sheet': 'Quotes', 'range': 'C1:D2', 'headerRow': 1, 'hasHeader': True, 'headers': ['Item', 'Valor'],
      })
      self.assertTrue(any('numberStyles' in w and 'range' in w for w in result['result']['warnings']))
      payload.update(operation='summarize', inputs=[str(dest)], output=None,
                     options={'numberStyles': metadata}, readOnly=True)
      proc = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                            input=json.dumps(payload), text=True, capture_output=True, check=True)
      restored = json.loads(proc.stdout)['result']
      self.assertEqual(set(restored['preview']['stats']), {'Item', 'Valor'})
      self.assertEqual(restored['preview']['stats']['Valor']['sum'], 1234)
      self.assertEqual(restored['warnings'], [])
      explicit = sheet.run('summarize', [dest], None, {
        'numberStyles': metadata, 'sheet': 'Quotes', 'range': 'C1:D2', 'headerRow': 1,
      })
      self.assertEqual(explicit['preview']['stats']['Valor']['sum'], 1234)
      for conflict in ({'range': 'A1:B3'}, {'sheet': 'Wrong'}, {'headerRow': 2}, {'hasHeader': False}):
        with self.subTest(conflict=conflict), self.assertRaises(DocumentToolError) as ctx:
          sheet.run('summarize', [dest], None, {'numberStyles': metadata, **conflict})
        self.assertEqual(ctx.exception.code, 'INVALID_OPTIONS')
      wb = openpyxl.load_workbook(dest)
      self.assertEqual([wb.active['B2'].value, wb.active['B3'].value], ['1.234', '2.345'])
      wb.active['D1'] = 'Different header'
      changed = base / 'changed.xlsx'
      wb.save(changed)
      wb.close()
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('summarize', [changed], None, {'numberStyles': metadata})
      self.assertEqual(ctx.exception.code, 'INVALID_OPTIONS')
      self.assertEqual(_sha256(src), source_hash)

  def test_filter_to_new_sheet_relocates_formulas_with_the_copied_cells(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      src, dest = base / 'source.xlsx', base / 'filtered.xlsx'
      wb = openpyxl.Workbook()
      ws = wb.active
      ws.title = "Source O'Brien"
      for row in [
        ['Preamble'],
        ['Ignore', 'Ignore2', 'Amount', 'Fee', 'Total', 'Mixed', 'Label'],
        ['a', 'b', 1, 5, '=INDIRECT("C3")', '=C3', '=C3'],  # excluded formulas aren't copied
        ['a', 'b', 7, 3, '=SUM(C4:D4)', '=$C4+C$4+$C$4', '''=IF(C4>0,"C4",'Source O''Brien'!C3)'''],
        ['a', 'b', 9, 2, '=SUM(C4:D5)', "=LOG10(C5)+'Rates'!$B$1", '=C5'],
      ]:
        ws.append(row)
      rates = wb.create_sheet('Rates')
      rates['B1'] = 2
      wb.save(src)
      wb.close()
      digest = _sha256(src)
      payload = {'module': 'sheet', 'operation': 'filter', 'inputs': [str(src)], 'output': str(dest),
                 'tempDir': str(base), 'options': {'range': 'C2:G5', 'sheet': "Source O'Brien",
                   'filters': [{'column': 'Amount', 'op': 'gt', 'value': 5}], 'targetSheet': 'Chosen'}}
      proc = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                            input=json.dumps(payload), text=True, capture_output=True, check=True)
      result = json.loads(proc.stdout)
      self.assertTrue(result['ok'])
      self.assertTrue(result['outputs'][0]['reopened']['checked'])
      self.assertEqual(result['result']['preview']['matchedRows'], 2)
      wb = openpyxl.load_workbook(dest, data_only=False)
      try:
        out = wb['Chosen']
        self.assertEqual(list(out.values), [
          ('Amount', 'Fee', 'Total', 'Mixed', 'Label'),
          (7, 3, '=SUM(A2:B2)', '=$A2+A$2+$A$2', '''=IF(A2>0,"C4",'Source O''Brien'!C3)'''),
          (9, 2, '=SUM(A2:B3)', "=LOG10(A3)+'Rates'!$B$1", '=A3'),
        ])
        self.assertEqual(wb["Source O'Brien"]['E4'].value, '=SUM(C4:D4)')
        self.assertEqual(wb['Rates']['B1'].value, 2)
      finally:
        wb.close()
      self.assertEqual(_sha256(src), digest)

  def test_filter_to_new_sheet_rejects_unmappable_formula_references(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      for i, formula in enumerate([
        '=C2*2', '=C3+A3', '=SUM(C2:C4)', '=INDIRECT("C3")',
        '=TaxRate', '=SUM(C:C)', ArrayFormula('D3', '=C3*2'),
      ]):
        with self.subTest(formula=str(formula)):
          src, dest = base / f'input-{i}.xlsx', base / f'output-{i}.xlsx'
          wb = openpyxl.Workbook()
          for row in [('Outside', 'Unused', 'Amount', 'Total'), (1, 2, 3, 0),
                      (10, 2, 7, formula), (1, 2, 9, '=C4*2')]:
            wb.active.append(row)
          wb.save(src)
          wb.close()
          digest = _sha256(src)
          with self.assertRaises(DocumentToolError) as error:
            sheet.run('filter', [src], dest, {
              'range': 'C1:D4', 'targetSheet': 'Chosen',
              'filters': [{'column': 'Amount', 'op': 'gt', 'value': 5}],
            })
          self.assertEqual(error.exception.code, 'UNMAINTAINABLE_FORMULA')
          self.assertFalse(dest.exists())
          self.assertEqual(_sha256(src), digest)

  def test_filter_to_new_sheet_preserves_static_global_defined_names(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      for i, definition in enumerate(('2', '-2', "'Rates'!$B$1", "'Rates'!$B$1:$B$2")):
        with self.subTest(definition=definition):
          src, dest = base / f'source-{i}.xlsx', base / f'filtered-{i}.xlsx'
          wb = openpyxl.Workbook()
          for row in [('Amount', 'Total'), (3, '=A2*SUM(TaxRate)'), (7, '=A3*SUM(taxrate)')]:
            wb.active.append(row)
          rates = wb.create_sheet('Rates')
          rates['B1'], rates['B2'] = 2, 3
          wb.defined_names.add(DefinedName('TaxRate', attr_text=definition))
          wb.save(src)
          wb.close()
          digest = _sha256(src)
          result = sheet.run('filter', [src], dest, {
            'targetSheet': 'Chosen', 'filters': [{'column': 'Amount', 'op': 'gt', 'value': 5}],
          })
          self.assertEqual(result['preview']['matchedRows'], 1)
          wb = openpyxl.load_workbook(dest)
          try:
            self.assertEqual(wb['Chosen']['B2'].value, '=A2*SUM(taxrate)')
            self.assertEqual(wb.defined_names['TaxRate'].attr_text, definition)
            self.assertEqual(wb['Rates']['B1'].value, 2)
            self.assertEqual(wb['Sheet']['B3'].value, '=A3*SUM(taxrate)')
          finally:
            wb.close()
          self.assertEqual(_sha256(src), digest)

  def test_filter_to_new_sheet_rejects_relative_dynamic_or_shadowed_names(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      cases = [
        ("'Rates'!B1", False), ("'Rates'!$B1", False), ("'Rates'!B$1", False),
        ("OFFSET('Rates'!$B$1,1,0)", False), ("'[missing.xlsx]Rates'!$B$1", False),
        ("'Missing'!$B$1", False), ('2+3', False), ('2', True),
      ]
      for i, (definition, shadow) in enumerate(cases):
        with self.subTest(definition=definition, shadow=shadow):
          src, dest = base / f'source-{i}.xlsx', base / f'filtered-{i}.xlsx'
          wb = openpyxl.Workbook()
          for row in [('Amount', 'Total'), (3, '=A2*TaxRate'), (7, '=A3*TaxRate')]:
            wb.active.append(row)
          rates = wb.create_sheet('Rates')
          rates['B1'] = 2
          wb.defined_names.add(DefinedName('TaxRate', attr_text=definition))
          if shadow:
            wb.active.defined_names.add(DefinedName('taxrate', attr_text='99'))
          wb.save(src)
          wb.close()
          digest = _sha256(src)
          with self.assertRaises(DocumentToolError) as error:
            sheet.run('filter', [src], dest, {
              'targetSheet': 'Chosen', 'filters': [{'column': 'Amount', 'op': 'gt', 'value': 5}],
            })
          self.assertEqual(error.exception.code, 'UNMAINTAINABLE_FORMULA')
          self.assertFalse(dest.exists())
          self.assertEqual(_sha256(src), digest)

  def test_filter_to_new_sheet_rejects_references_hidden_in_function_openers(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      cases = [
        ('=SUM(C3:INDEX(C3:C5,2))', None),
        ('=SUM($C$3:INDEX(C3:C5,2))', None),
        ('=SUM(C3 :INDEX(C3:C5,2))', None),
        ('=SUM(INDEX(C3:C5,2):C5)', None),
        ("=SUM('Rates'!$B$1:INDEX(C3:C5,2))", None),
        ("=SUM(INDEX(C3:C5,2):'Rates'!$B$1)", None),
        ('=INDEX(C3:C5,2)', '=INDEX(A2:A4,2)'),
        ('=_xlfn.XLOOKUP(C3,C3:C5,C3:C5)', '=_xlfn.XLOOKUP(A2,A2:A4,A2:A4)'),
        ("=SUM('Rates'!$B$1:$B$2)+LOG10(C3)", "=SUM('Rates'!$B$1:$B$2)+LOG10(A2)"),
        ('=SUM(C3:C5)', '=SUM(A2:A4)'),
        ('''=IF(C3>0,"C3:INDEX(",LOG10(C3))''', '''=IF(A2>0,"C3:INDEX(",LOG10(A2))'''),
        ("='Rates'!$B$1+INDEX(C3:C5,2)", "='Rates'!$B$1+INDEX(A2:A4,2)"),
      ]
      for i, (formula, expected) in enumerate(cases):
        with self.subTest(formula=formula):
          src, dest = base / f'input-{i}.xlsx', base / f'output-{i}.xlsx'
          wb = openpyxl.Workbook()
          for row in [('Unused', 'Other', 'Amount', 'Total'), ('a', 'b', 0, '=C2'),
                      ('a', 'b', 3, formula), ('a', 'b', 5, '=C4'), ('a', 'b', 7, '=C5')]:
            wb.active.append(row)
          wb.create_sheet('Rates')['B1'] = 2
          wb.save(src)
          wb.close()
          digest = _sha256(src)
          payload = {'module': 'sheet', 'operation': 'filter', 'inputs': [str(src)], 'output': str(dest),
                     'tempDir': str(base), 'options': {'range': 'C1:D5', 'targetSheet': 'Chosen',
                       'filters': [{'column': 'Amount', 'op': 'gt', 'value': 0}]}}
          p = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                             input=json.dumps(payload), text=True, capture_output=True)
          result = json.loads(p.stdout)
          if expected is None:
            self.assertEqual(p.returncode, 1)
            self.assertEqual(result['error']['code'], 'UNMAINTAINABLE_FORMULA')
            self.assertFalse(dest.exists())
          else:
            self.assertEqual(p.returncode, 0)
            self.assertTrue(result['outputs'][0]['reopened']['checked'])
            wb = openpyxl.load_workbook(dest, data_only=False)
            try:
              self.assertEqual(wb['Chosen']['B2'].value, expected)
            finally:
              wb.close()
          self.assertEqual(_sha256(src), digest)

  def test_filter_to_new_sheet_recognizes_names_outside_the_excel_grid(self):
    with tempfile.TemporaryDirectory() as tmp:
      base = Path(tmp)
      cases = [
        ('YTD2026', '2', False, True),
        ('XFE1', "'Rates'!$B$1", False, True),
        ('A1048577', '-2', False, True),
        ('YTD2026', '2', True, False),
        ('Infinity', '2', True, False),
        ('TaxRate', 'NaN', False, False),
        ('TaxRate', '-Inf', False, False),
        ('TaxRate', '-1.5E-3', False, True),
        ('YTD2026', "OFFSET('Rates'!$B$1,1,0)", False, False),
        ('YTD2026', None, False, False),
        ('TaxRate', "'Rates'!$XFE$1", False, False),
      ]
      for i, (name, definition, shadow, accepted) in enumerate(cases):
        with self.subTest(name=name, definition=definition, shadow=shadow):
          src, dest = base / f'source-{i}.xlsx', base / f'filtered-{i}.xlsx'
          wb = openpyxl.Workbook()
          for row in [('Amount', 'Total'), (3, '=A2'), (7, f'=A3*{name}')]:
            wb.active.append(row)
          wb.create_sheet('Rates')['B1'] = 2
          if definition is not None:
            wb.defined_names.add(DefinedName(name, attr_text=definition))
          if shadow:
            wb.active.defined_names.add(DefinedName(name.lower(), attr_text='99'))
          wb.save(src)
          wb.close()
          digest = _sha256(src)
          payload = {'module': 'sheet', 'operation': 'filter', 'inputs': [str(src)], 'output': str(dest),
                     'tempDir': str(base), 'options': {'targetSheet': 'Chosen',
                       'filters': [{'column': 'Amount', 'op': 'gt', 'value': 5}]}}
          p = subprocess.run([sys.executable, str(ROOT / 'desktop/documents/runner.py')],
                             input=json.dumps(payload), text=True, capture_output=True)
          result = json.loads(p.stdout)
          if accepted:
            self.assertEqual(p.returncode, 0)
            self.assertTrue(result['outputs'][0]['reopened']['checked'])
            wb = openpyxl.load_workbook(dest)
            try:
              self.assertEqual(wb['Chosen']['B2'].value, f'=A2*{name}')
              self.assertEqual(wb.defined_names[name].attr_text, definition)
            finally:
              wb.close()
          else:
            self.assertEqual(p.returncode, 1)
            self.assertEqual(result['error']['code'], 'UNMAINTAINABLE_FORMULA')
            self.assertFalse(dest.exists())
          self.assertEqual(_sha256(src), digest)

  def test_unconfirmed_quote_number_requires_explicit_style(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'quotes.csv'
      src.write_text('Vendor;Unit price;Shipping\nA;1.234;0\nB;5;0\n', encoding='utf-8')
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('quotes', [src], None, {})
      self.assertEqual(ctx.exception.code, 'INVALID_INPUT')
      restored = sheet.run('quotes', [src], None, {'numberStyles': {'2': 'comma'}})
      self.assertEqual(restored['preview']['winner']['vendor'], 'B')
      self.assertEqual(restored['preview']['ranked'][1]['total'], 1234)
      self.assertEqual(restored['warnings'], [])
      for invalid in ({'0': 'dot'}, {'2': 'unknown'}, {'4': 'comma'}):
        with self.assertRaises(DocumentToolError) as ctx:
          sheet.run('quotes', [src], None, {'numberStyles': invalid})
        self.assertEqual(ctx.exception.code, 'INVALID_OPTIONS')
      # A hint cannot override contrary evidence.
      src.write_text('Vendor;Unit price\nA;1.25\nB;2\n', encoding='utf-8')
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('quotes', [src], None, {'numberStyles': {'2': 'comma'}})
      self.assertEqual(ctx.exception.code, 'INVALID_INPUT')

  def test_quote_lead_time_uses_column_evidence_and_rejects_ambiguous_limit(self):
    with tempfile.TemporaryDirectory() as tmp:
      src = Path(tmp) / 'quotes.csv'
      src.write_text('Vendor;Unit price;Lead time\nA;10;1,500 days\nB;20;1.25 days\n', encoding='utf-8')
      result = sheet.run('quotes', [src], None, {'maxLeadTime': 2})
      self.assertEqual(result['preview']['winner']['vendor'], 'B')
      a = next(row for row in result['preview']['ranked'] if row['vendor'] == 'A')
      self.assertEqual((a['leadTimeDays'], a['qualified']), (1500, False))

      # A separator with three trailing digits and no independent evidence is ambiguous.
      src.write_text('Vendor;Unit price;Lead time\nA;10;1,500 days\nB;20;1 day\n', encoding='utf-8')
      result = sheet.run('quotes', [src], None, {'maxLeadTime': 2})
      self.assertEqual(result['preview']['winner']['vendor'], 'B')
      self.assertTrue(any('1,500 days' in w for w in result['warnings']))
      with self.assertRaises(DocumentToolError) as ctx:
        sheet.run('quotes', [src], None, {'maxLeadTime': '1,500 days'})
      self.assertEqual(ctx.exception.code, 'INVALID_OPTIONS')

      src.write_text('Vendor;Unit price;Lead time\nA;10;1,500 days\nB;20;1,25 days\n', encoding='utf-8')
      result = sheet.run('quotes', [src], None, {'maxLeadTime': '1,5 days'})
      self.assertEqual((result['preview']['winner']['vendor'], result['preview']['winner']['leadTimeDays']), ('A', 1.5))

  def test_filter_fill_totals_and_gb18030_csv(self):
    with tempfile.TemporaryDirectory() as tmp:
      tmp_dir = Path(tmp)
      gb_csv = tmp_dir / 'gb18030-orders.csv'
      gb_csv.write_bytes('供应商,单价,数量,运费\n松木工坊,45,8,40\nCedar,45,8,27\n北境建材,50,8,30\n'.encode('gb18030'))

      insp = sheet.run('inspect', [gb_csv], None, {})
      self.assertEqual(insp['preview']['encoding'], 'gb18030')
      self.assertEqual(insp['preview']['totalRows'], 3)

      # Fill total formulas + totals row from CSV into .xlsx
      filled_xlsx = tmp_dir / 'filled.xlsx'
      fill_res = sheet.run(
        'fill',
        [gb_csv],
        filled_xlsx,
        {
          'range': 'E2:E4',
          'header': '总价',
          'rule': 'total',
          'totals': {'数量': 'SUM', '总价': 'SUM'},
        },
      )
      self.assertEqual(fill_res['preview']['filledFormulas'], 5)

      wb = openpyxl.load_workbook(filled_xlsx, data_only=False)
      try:
        ws = wb.active
        self.assertEqual(ws['E1'].value, '总价')
        self.assertEqual(ws['E2'].value, '=B2*C2+D2')
        self.assertEqual(ws['E4'].value, '=B4*C4+D4')
        self.assertEqual(ws['C5'].value, '=SUM(C2:C4)')
        self.assertEqual(ws['E5'].value, '=SUM(E2:E4)')
      finally:
        wb.close()

      # Filter to a new sheet (non-destructive: keeps Sheet1 formulas untouched)
      filtered_xlsx = tmp_dir / 'filtered.xlsx'
      flt_res = sheet.run(
        'filter',
        [filled_xlsx],
        filtered_xlsx,
        {
          'range': 'A1:E4',
          'filters': [{'column': '单价', 'op': 'lte', 'value': 45}, {'column': '运费', 'op': 'lt', 'value': 35}],
          'targetSheet': '筛选结果',
        },
      )
      self.assertEqual(flt_res['preview']['matchedRows'], 1)
      wb2 = openpyxl.load_workbook(filtered_xlsx, data_only=False)
      try:
        self.assertIn('筛选结果', wb2.sheetnames)
        self.assertEqual(wb2['筛选结果']['A2'].value, 'Cedar')
        self.assertEqual(wb2['筛选结果']['E2'].value, '=B2*C2+D2')
        self.assertEqual(wb2['Sheet1']['E5'].value, '=SUM(E2:E4)')
      finally:
        wb2.close()


if __name__ == '__main__':
  unittest.main()
