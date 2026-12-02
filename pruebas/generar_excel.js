// Crea un Excel de ejemplo (ficticio) para las pruebas: lista de motores para un tablero
const XLSX = require('xlsx');
const filas = [
  ['Item', 'Equipo', 'Potencia (HP)', 'Tensión (V)', 'Arranque', 'Cantidad'],
  [1, 'Bomba centrífuga', 20, 440, 'Directo', 2],
  [2, 'Ventilador extractor', 7.5, 440, 'Variador', 1],
  [3, 'Faja transportadora', 10, 440, 'Estrella-triángulo', 1]
];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), 'Motores');
XLSX.writeFile(wb, require('path').join(__dirname, 'metrado_ejemplo.xlsx'));
console.log('metrado_ejemplo.xlsx listo');
