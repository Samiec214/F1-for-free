const NATIONALITY: Record<string, string> = {
  British: 'gb', Dutch: 'nl', Spanish: 'es', Mexican: 'mx', Monegasque: 'mc', Australian: 'au',
  French: 'fr', German: 'de', Finnish: 'fi', Canadian: 'ca', Japanese: 'jp', Chinese: 'cn',
  Thai: 'th', Danish: 'dk', American: 'us', Italian: 'it', Brazilian: 'br', Argentine: 'ar',
  Argentinian: 'ar', 'New Zealander': 'nz', Polish: 'pl', Russian: 'ru', Swedish: 'se',
  Belgian: 'be', Austrian: 'at', Swiss: 'ch', Venezuelan: 've', Colombian: 'co', Indian: 'in',
  Indonesian: 'id', Portuguese: 'pt', Hungarian: 'hu', Irish: 'ie', Czech: 'cz', Malaysian: 'my',
  'South African': 'za', Chilean: 'cl', Uruguayan: 'uy', Rhodesian: 'zw', Liechtensteiner: 'li',
  'East German': 'de', 'American-Italian': 'us', 'Argentine-Italian': 'ar', Emirati: 'ae',
  Estonian: 'ee', Israeli: 'il', Moroccan: 'ma', Zimbabwean: 'zw', Monégasque: 'mc',
}

const COUNTRY: Record<string, string> = {
  UK: 'gb', 'United Kingdom': 'gb', USA: 'us', 'United States': 'us', UAE: 'ae', 'Abu Dhabi': 'ae',
  Italy: 'it', Monaco: 'mc', 'Saudi Arabia': 'sa', Bahrain: 'bh', Australia: 'au', Japan: 'jp',
  China: 'cn', Azerbaijan: 'az', Spain: 'es', Canada: 'ca', Austria: 'at', Hungary: 'hu',
  Belgium: 'be', Netherlands: 'nl', Singapore: 'sg', Mexico: 'mx', Brazil: 'br', Qatar: 'qa',
  France: 'fr', Germany: 'de', Portugal: 'pt', Russia: 'ru', Turkey: 'tr', Malaysia: 'my',
  Korea: 'kr', India: 'in', Argentina: 'ar', 'South Africa': 'za', Sweden: 'se', Switzerland: 'ch',
  Morocco: 'ma', Vietnam: 'vn', Thailand: 'th', 'South Korea': 'kr', 'United Arab Emirates': 'ae',
  'United States of America': 'us',
}

function flagUrl(code?: string) {
  return code ? `https://flagcdn.com/w40/${code}.png` : undefined
}

export const nationalityFlag = (n?: string) => flagUrl(n ? NATIONALITY[n] : undefined)
export const countryFlag = (c?: string) => flagUrl(c ? COUNTRY[c] : undefined)
