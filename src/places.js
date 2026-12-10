// Philippine cities with approximate coordinates, so leagues and events can go on the map without a
// paid geocoding service. If a spot is off, set exact coordinates on the league or event.
// [name, province or region, latitude, longitude]
const LIST = [
  // Metro Manila
  ['Manila', 'Metro Manila', 14.599, 120.984], ['Quezon City', 'Metro Manila', 14.676, 121.044],
  ['Makati', 'Metro Manila', 14.555, 121.024], ['Pasig', 'Metro Manila', 14.576, 121.085],
  ['Taguig', 'Metro Manila', 14.518, 121.051], ['Caloocan', 'Metro Manila', 14.651, 120.973],
  ['Marikina', 'Metro Manila', 14.65, 121.103], ['Mandaluyong', 'Metro Manila', 14.579, 121.036],
  ['Parañaque', 'Metro Manila', 14.479, 121.02], ['Las Piñas', 'Metro Manila', 14.445, 120.993],
  ['Muntinlupa', 'Metro Manila', 14.408, 121.042], ['Pasay', 'Metro Manila', 14.538, 121.0],
  ['San Juan', 'Metro Manila', 14.602, 121.035], ['Valenzuela', 'Metro Manila', 14.7, 120.983],
  ['Malabon', 'Metro Manila', 14.662, 120.957], ['Navotas', 'Metro Manila', 14.667, 120.942],
  // Luzon
  ['Angeles', 'Pampanga', 15.145, 120.588], ['San Fernando', 'Pampanga', 15.034, 120.684],
  ['Olongapo', 'Zambales', 14.829, 120.282], ['Baguio', 'Benguet', 16.402, 120.596],
  ['Dagupan', 'Pangasinan', 16.043, 120.334], ['Tarlac City', 'Tarlac', 15.486, 120.59],
  ['Cabanatuan', 'Nueva Ecija', 15.486, 120.967], ['Malolos', 'Bulacan', 14.844, 120.811],
  ['Meycauayan', 'Bulacan', 14.735, 120.957], ['Antipolo', 'Rizal', 14.586, 121.176],
  ['Cainta', 'Rizal', 14.578, 121.122], ['Bacoor', 'Cavite', 14.459, 120.94],
  ['Imus', 'Cavite', 14.43, 120.937], ['Dasmariñas', 'Cavite', 14.329, 120.937],
  ['Tagaytay', 'Cavite', 14.115, 120.962], ['Calamba', 'Laguna', 14.212, 121.165],
  ['Santa Rosa', 'Laguna', 14.312, 121.112], ['San Pablo', 'Laguna', 14.07, 121.326],
  ['Batangas City', 'Batangas', 13.757, 121.058], ['Lipa', 'Batangas', 13.941, 121.163],
  ['Lucena', 'Quezon', 13.931, 121.617], ['Naga', 'Camarines Sur', 13.621, 123.195],
  ['Legazpi', 'Albay', 13.139, 123.744], ['Puerto Princesa', 'Palawan', 9.74, 118.736],
  ['Laoag', 'Ilocos Norte', 18.198, 120.594], ['Vigan', 'Ilocos Sur', 17.575, 120.387],
  ['Tuguegarao', 'Cagayan', 17.613, 121.727], ['Santiago', 'Isabela', 16.688, 121.549],
  ['Calapan', 'Oriental Mindoro', 13.411, 121.18],
  // Luzon towns
  ['Mabalacat', 'Pampanga', 15.223, 120.574], ['Apalit', 'Pampanga', 14.949, 120.758],
  ['Guagua', 'Pampanga', 14.966, 120.633], ['Lubao', 'Pampanga', 14.94, 120.6],
  ['Porac', 'Pampanga', 15.072, 120.542], ['Floridablanca', 'Pampanga', 14.974, 120.528],
  ['Capas', 'Tarlac', 15.329, 120.59], ['Concepcion', 'Tarlac', 15.324, 120.655],
  ['San Jose del Monte', 'Bulacan', 14.814, 121.045], ['Marilao', 'Bulacan', 14.758, 120.948],
  ['Bocaue', 'Bulacan', 14.798, 120.926], ['Baliwag', 'Bulacan', 14.955, 120.897],
  ['Balanga', 'Bataan', 14.676, 120.536], ['Mariveles', 'Bataan', 14.433, 120.486],
  ['Cavite City', 'Cavite', 14.483, 120.897], ['General Trias', 'Cavite', 14.386, 120.881],
  ['Biñan', 'Laguna', 14.333, 121.08], ['San Pedro', 'Laguna', 14.358, 121.058],
  ['Cabuyao', 'Laguna', 14.272, 121.125], ['Los Baños', 'Laguna', 14.17, 121.243],
  ['Taytay', 'Rizal', 14.557, 121.132], ['San Mateo', 'Rizal', 14.698, 121.122],
  ['Rodriguez', 'Rizal', 14.73, 121.145], ['Urdaneta', 'Pangasinan', 15.976, 120.571],
  ['San Carlos', 'Pangasinan', 15.928, 120.348], ['Alaminos', 'Pangasinan', 16.155, 119.98],
  ['San Jose', 'Nueva Ecija', 15.79, 120.99], ['Gapan', 'Nueva Ecija', 15.307, 120.947],
  ['Iriga', 'Camarines Sur', 13.42, 123.41], ['Sorsogon City', 'Sorsogon', 12.974, 124.006],
  ['Masbate City', 'Masbate', 12.37, 123.62], ['Ilagan', 'Isabela', 17.148, 121.889],
  ['Cauayan', 'Isabela', 16.93, 121.77], ['San Fernando', 'La Union', 16.616, 120.317],
  // Visayas
  ['Cebu City', 'Cebu', 10.316, 123.885], ['Mandaue', 'Cebu', 10.323, 123.922],
  ['Lapu-Lapu', 'Cebu', 10.31, 123.949], ['Iloilo City', 'Iloilo', 10.72, 122.562],
  ['Bacolod', 'Negros Occidental', 10.676, 122.951], ['Dumaguete', 'Negros Oriental', 9.307, 123.308],
  ['Tacloban', 'Leyte', 11.244, 125.004], ['Ormoc', 'Leyte', 11.006, 124.607],
  ['Tagbilaran', 'Bohol', 9.648, 123.854], ['Roxas City', 'Capiz', 11.585, 122.751],
  ['Kalibo', 'Aklan', 11.708, 122.364], ['Talisay', 'Cebu', 10.244, 123.849],
  ['Toledo', 'Cebu', 10.378, 123.638], ['Danao', 'Cebu', 10.52, 124.03],
  ['Silay', 'Negros Occidental', 10.8, 122.97], ['Kabankalan', 'Negros Occidental', 9.99, 122.81],
  ['Catbalogan', 'Samar', 11.775, 124.886], ['Calbayog', 'Samar', 12.067, 124.6],
  // Mindanao
  ['Davao City', 'Davao del Sur', 7.19, 125.455], ['Cagayan de Oro', 'Misamis Oriental', 8.454, 124.632],
  ['General Santos', 'South Cotabato', 6.116, 125.172], ['Zamboanga City', 'Zamboanga del Sur', 6.921, 122.079],
  ['Butuan', 'Agusan del Norte', 8.948, 125.54], ['Iligan', 'Lanao del Norte', 8.228, 124.245],
  ['Cotabato City', 'Maguindanao', 7.223, 124.246], ['Koronadal', 'South Cotabato', 6.5, 124.847],
  ['Surigao City', 'Surigao del Norte', 9.789, 125.495], ['Tagum', 'Davao del Norte', 7.448, 125.808],
  ['Valencia', 'Bukidnon', 7.906, 125.094], ['Malaybalay', 'Bukidnon', 8.157, 125.127],
  ['Dipolog', 'Zamboanga del Norte', 8.588, 123.341], ['Pagadian', 'Zamboanga del Sur', 7.826, 123.437],
  ['Ozamiz', 'Misamis Occidental', 8.148, 123.842], ['Kidapawan', 'Cotabato', 7.008, 125.089],
  ['Digos', 'Davao del Sur', 6.75, 125.357], ['Marawi', 'Lanao del Sur', 7.999, 124.293],
  ['Panabo', 'Davao del Norte', 7.308, 125.684], ['Mati', 'Davao Oriental', 6.955, 126.217],
  ['Gingoog', 'Misamis Oriental', 8.823, 125.1], ['Bislig', 'Surigao del Sur', 8.21, 126.32],
  ['Polomolok', 'South Cotabato', 6.22, 125.06], ['Tacurong', 'Sultan Kudarat', 6.69, 124.676],
];

export const PLACES = LIST.map(([name, province, lat, lng]) => ({ name, province, lat, lng }));

const key = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\bcity\b|[^a-z]/g, '');
// When two towns share a name, the plain name means the first one listed; add the province for the other.
const byKey = new Map();
for (const p of PLACES) if (!byKey.has(key(p.name))) byKey.set(key(p.name), p);
byKey.set(key('Metro Manila'), PLACES[0]);
byKey.set(key('NCR'), PLACES[0]);
byKey.set(key('Davao'), byKey.get(key('Davao City')));
byKey.set(key('Cebu'), byKey.get(key('Cebu City')));

/**
 * Coordinates for a town ("Mabalacat", "Mabalacat, Pampanga", "Quezon City"), or null when unknown.
 * A province after a comma picks between towns with the same name (San Fernando, La Union).
 */
export function findPlace(city) {
  if (!city) return null;
  const [first, province] = String(city).split(',').map((x) => x.trim());
  if (province) {
    const hit = PLACES.find((p) => key(p.name) === key(first) && key(p.province) === key(province));
    if (hit) return hit;
  }
  return byKey.get(key(first)) || byKey.get(key(city)) || null;
}
