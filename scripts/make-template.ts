// Sotuvchi uchun Excel namunani yaratadi. Ustunlar o'zgargandagina ishlatiladi: node scripts/make-template.ts
import fs from 'node:fs';
import path from 'node:path';
import writeExcelFile from 'write-excel-file/node';

const header = ['Shtrix-kod', 'Nomi', 'Muallif', 'Narxi', 'Soni', 'Tili', 'Yozuvi', 'Bo‘limi', 'Nashriyot', 'Yili', 'Betlar soni', 'Muqovasi', 'Tavsif'];
const rows = [
  ['', 'O‘tkan kunlar', 'Abdulla Qodiriy', 45000, 3, 'o‘zbekcha', 'lotin', 'Badiiy', '', 2022, 400, 'qattiq', ''],
  ['', 'Sariq devni minib', 'Xudoyberdi To‘xtaboyev', 38000, 5, 'o‘zbekcha', 'lotin', 'Bolalar', '', '', '', 'yumshoq', ''],
];
const out = path.join(import.meta.dirname, '../apps/api/assets/namuna.xlsx');
fs.mkdirSync(path.dirname(out), { recursive: true });
await writeExcelFile(
  // Shtrix-kod ustuni matn bo'ladi: Excel uni 9,78E+12 ko'rinishiga o'tkazib yubormasligi uchun.
  [header.map((value) => ({ value, fontWeight: 'bold' as const })), ...rows.map((row) => row.map((value, i) =>
    (i === 0 ? { value: String(value), type: String, format: '@' } : value === '' ? null : { value })))],
  { columns: [18, 28, 26, 10, 8, 12, 10, 24, 20, 8, 12, 12, 40].map((width) => ({ width })) },
).toFile(out);
console.log(out);
