export const editionFields = [
  ['condition', 'Состояние'],
  ['publisher', 'Издательство'],
  ['year', 'Год издания'],
] as const;

export function trimEditionText(value: string) {
  return value.replace(/^[ \t\r\n\f\v]+|[ \t\r\n\f\v]+$/g, '');
}

export function belongsToField(name: string, key: string, label: string) {
  const normalized = trimEditionText(name);
  return normalized === key || normalized === label;
}

export function isEditionCharacteristic(name: string) {
  return editionFields.some(([key, label]) => belongsToField(name, key, label));
}
