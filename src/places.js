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
  // Visayas
  ['Cebu City', 'Cebu', 10.316, 123.885], ['Mandaue', 'Cebu', 10.323, 123.922],
  ['Lapu-Lapu', 'Cebu', 10.31, 123.949], ['Iloilo City', 'Iloilo', 10.72, 122.562],
  ['Bacolod', 'Negros Occidental', 10.676, 122.951], ['Dumaguete', 'Negros Oriental', 9.307, 123.308],
  ['Tacloban', 'Leyte', 11.244, 125.004], ['Ormoc', 'Leyte', 11.006, 124.607],
  ['Tagbilaran', 'Bohol', 9.648, 123.854], ['Roxas City', 'Capiz', 11.585, 122.751],
  ['Kalibo', 'Aklan', 11.708, 122.364],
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
];

export const PLACES = LIST.map(([name, province, lat, lng]) => ({ name, province, lat, lng }));

const key = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\bcity\b|[^a-z]/g, '');
const byKey = new Map(PLACES.map((p) => [key(p.name), p]));
byKey.set(key('Metro Manila'), PLACES[0]);
byKey.set(key('NCR'), PLACES[0]);
byKey.set(key('Davao'), byKey.get(key('Davao City')));
byKey.set(key('Cebu'), byKey.get(key('Cebu City')));

/** Coordinates for a city name ("Quezon City", "QC" is not guessed), or null when unknown. */
export function findPlace(city) {
  if (!city) return null;
  const first = String(city).split(',')[0]; // "Makati, Metro Manila" → "Makati"
  return byKey.get(key(first)) || byKey.get(key(city)) || null;
}
