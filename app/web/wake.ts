// ICAO wake turbulence category (Doc 8643) by aircraft type designator, as written after the type on a strip
// ("A359/H"). Only types we are sure of: anything else gets no letter rather than a guess.

const SUPER = new Set(['A388', 'A225']);
const HEAVY = new Set([
  'A306', 'A30B', 'A310', 'A332', 'A333', 'A337', 'A338', 'A339', 'A342', 'A343', 'A345', 'A346', 'A359', 'A35K', 'A3ST', 'A400',
  'B703', 'B742', 'B743', 'B744', 'B748', 'B74S', 'B762', 'B763', 'B764', 'B772', 'B773', 'B77L', 'B77W', 'B778', 'B779',
  'B788', 'B789', 'B78X', 'BLCF', 'MD11', 'DC10', 'L101', 'IL62', 'IL76', 'IL86', 'IL96', 'A124', 'AN22', 'C17', 'C5M', 'K35R', 'KC10', 'E3CF', 'E6', 'Y20',
]);
const MEDIUM = new Set([
  'A318', 'A319', 'A320', 'A321', 'A19N', 'A20N', 'A21N', 'BCS1', 'BCS3', 'B712', 'B732', 'B733', 'B734', 'B735', 'B736', 'B737', 'B738', 'B739',
  'B37M', 'B38M', 'B39M', 'B3XM', 'B752', 'B753', 'E170', 'E175', 'E190', 'E195', 'E290', 'E295', 'E135', 'E145', 'CRJ2', 'CRJ7', 'CRJ9', 'CRJX',
  'AT43', 'AT45', 'AT72', 'AT75', 'AT76', 'DH8A', 'DH8B', 'DH8C', 'DH8D', 'SB20', 'SF34', 'F70', 'F100', 'RJ85', 'RJ1H', 'SU95', 'MD82', 'MD83',
  'MD88', 'MD90', 'C130', 'C30J', 'GLF4', 'GLF5', 'GLF6', 'GL5T', 'GLEX', 'GL7T', 'CL60', 'F900', 'FA7X', 'FA8X', 'C295', 'CN35',
]);
const LIGHT = new Set([
  'C150', 'C152', 'C162', 'C172', 'C177', 'C182', 'C206', 'C208', 'C210', 'P28A', 'P28B', 'P28R', 'PA32', 'PA34', 'PA44', 'PA46', 'DA20', 'DA40',
  'DA42', 'DA62', 'SR20', 'SR22', 'BE20', 'BE36', 'BE58', 'BE9L', 'TBM7', 'TBM8', 'TBM9', 'PC12', 'C25A', 'C25B', 'C510', 'E50P', 'MU2', 'R44', 'R22', 'Y12',
]);

export function wakeCat(type: string | null): 'J' | 'H' | 'M' | 'L' | null {
  if (!type) return null;
  const t = type.toUpperCase();
  if (SUPER.has(t)) return 'J';
  if (HEAVY.has(t)) return 'H';
  if (MEDIUM.has(t)) return 'M';
  if (LIGHT.has(t)) return 'L';
  return null;
}
