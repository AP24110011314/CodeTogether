import sqlite3
import sys


def format_table(headers, rows):
    widths = [len(str(h)) for h in headers]
    str_rows = [[('NULL' if v is None else str(v)) for v in row] for row in rows]
    for row in str_rows:
        for i, val in enumerate(row):
            if len(val) > widths[i]:
                widths[i] = len(val)
    lines = [
        ' | '.join(str(headers[i]).ljust(widths[i]) for i in range(len(headers))),
        '-+-'.join('-' * widths[i] for i in range(len(headers))),
    ]
    for row in str_rows:
        lines.append(' | '.join(row[i].ljust(widths[i]) for i in range(len(headers))))
    return '\n'.join(lines)


def split_sql_statements(sql_text):
    parts = sql_text.split(';')
    statements = []
    buf = ''
    for idx, part in enumerate(parts):
        is_last = idx == len(parts) - 1
        buf += part if is_last else f'{part};'
        if not is_last and sqlite3.complete_statement(buf):
            if buf.strip():
                statements.append(buf.strip())
            buf = ''
    if buf.strip():
        statements.append(buf.strip())
    return statements


def main():
    if len(sys.argv) < 2:
        sys.stderr.write('Missing SQL file path\n')
        sys.exit(1)

    with open(sys.argv[1], 'r', encoding='utf-8') as f:
        sql_text = f.read()

    conn = sqlite3.connect(':memory:')
    cur = conn.cursor()

    for stmt in split_sql_statements(sql_text):
        cur.execute(stmt)
        if cur.description:
            headers = [col[0] for col in cur.description]
            rows = cur.fetchall()
            print(format_table(headers, rows))
        elif cur.rowcount is not None and cur.rowcount >= 0:
            print(f'OK ({cur.rowcount} row(s) affected)')

    conn.commit()
    conn.close()


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        sys.stderr.write(f'SQL Error: {exc}\n')
        sys.exit(1)
