export const formatMinorMoney = (value, currency = 'USD') => {
  const minor = Number(value || 0);
  const major = minor / 100;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(major);
};

export const parseMajorMoney = (input) => {
  const normalized = String(input || '').trim();
  if (!normalized) {
    throw new Error('Amount is required');
  }

  const sign = normalized.startsWith('-') ? -1 : 1;
  const unsigned = normalized.replace('-', '');
  if (!/^\d+(\.\d{0,2})?$/.test(unsigned)) {
    throw new Error('Amount must be a number with up to 2 decimals');
  }

  const [wholePart, fractionPart = ''] = unsigned.split('.');
  const whole = Number(wholePart) * 100;
  const fraction = Number((fractionPart + '00').slice(0, 2));
  return sign * (whole + fraction);
};
