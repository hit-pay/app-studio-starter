/** Saves rows as a file that Excel, Numbers and Google Sheets open. The first row holds the titles. */
export function downloadCsv(name: string, rows: (string | number | null)[][]): void {
  const cell = (value: string | number | null) => {
    if (value === null) return ''
    if (typeof value === 'number') return String(value)
    // A text that starts like a formula would be run by a spreadsheet.
    const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value

    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  const url = URL.createObjectURL(new Blob(['\ufeff', rows.map((row) => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: `${name}.csv` })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
