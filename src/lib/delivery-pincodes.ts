// Madurai postal areas screened using a 10 km straight-line radius from Othakadai Junction.
const deliveryPincodes = new Set([
  '625001', '625002', '625007', '625009', '625012', '625014', '625016', '625017', '625018',
  '625020', '625022', '625023', '625104', '625107', '625122', '625201', '625301',
]);

export const deliveryPincodeError = 'NutriSun delivery isn’t currently listed for this PIN code. Contact customer care to check your address.';

export function isDeliveryPincode(pincode: string) {
  return deliveryPincodes.has(pincode.trim());
}
