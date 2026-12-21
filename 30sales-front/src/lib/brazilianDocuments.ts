export function isBrazilianLandline(digits: string): boolean {
  if (digits.length === 12 && digits.startsWith('55')) return /^[2-5]/.test(digits.slice(4))
  if (digits.length === 10) return /^[2-5]/.test(digits.slice(2))
  return false
}

export function isValidCpf(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  if (!/^\d{11}$/.test(digits) || /^([0-9])\1{10}$/.test(digits)) return false
  const checkDigit = (length: number, weightStart: number) => {
    const sum = digits.slice(0, length).split('').reduce((total, digit, index) => total + Number(digit) * (weightStart - index), 0)
    const remainder = (sum * 10) % 11
    return remainder === 10 ? 0 : remainder
  }
  return checkDigit(9, 10) === Number(digits[9]) && checkDigit(10, 11) === Number(digits[10])
}

export function isValidCnpj(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  if (!/^\d{14}$/.test(digits) || /^([0-9])\1{13}$/.test(digits)) return false
  const calculateDigit = (base: string, weights: readonly number[]) => {
    const sum = base.split('').reduce((total, digit, index) => total + Number(digit) * weights[index]!, 0)
    const remainder = sum % 11
    return remainder < 2 ? 0 : 11 - remainder
  }
  const first = calculateDigit(digits.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
  const second = calculateDigit(digits.slice(0, 12) + first, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
  return first === Number(digits[12]) && second === Number(digits[13])
}
