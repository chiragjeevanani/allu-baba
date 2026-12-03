import RazorpayCheckout from 'react-native-razorpay';
import { colors } from '../theme';

/**
 * Opens Razorpay Checkout inside the app for a pending order (payment.checkout from the server).
 * UPI apps such as GPay and PhonePe open from it directly. Resolves when Razorpay reports a payment and
 * rejects when the member closes it, but only the server decides whether the payment worked.
 */
export const openCheckout = (checkout, user) =>
  RazorpayCheckout.open({
    key: checkout.key,
    order_id: checkout.order_id,
    amount: checkout.amount,
    currency: checkout.currency,
    name: 'ALLU BABA',
    prefill: { contact: user?.phone ?? '', name: user?.display_name ?? '' },
    theme: { color: colors.accent },
  });
