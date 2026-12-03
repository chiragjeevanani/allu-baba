// Razorpay Checkout on the website: a pop-up on the page, so members never leave ALLU BABA.
// Matches mobile/src/lib/checkout.js. Only the server decides whether a payment worked.

let loading = null
const loadRazorpay = () => {
  loading ??= new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve()
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    script.onload = resolve
    script.onerror = () => {
      loading = null
      reject(new Error('Razorpay Checkout could not be loaded.'))
    }
    document.head.appendChild(script)
  })
  return loading
}

/** Resolves when Razorpay reports a payment, and rejects when the member closes the pop-up. */
export async function openCheckout(checkout, user) {
  await loadRazorpay()
  return new Promise((resolve, reject) => {
    const razorpay = new window.Razorpay({
      key: checkout.key,
      order_id: checkout.order_id,
      amount: checkout.amount,
      currency: checkout.currency,
      name: 'ALLU BABA',
      prefill: { contact: user?.phone ?? '', name: user?.display_name ?? '' },
      theme: { color: '#F5B83A' },
      handler: resolve,
      modal: { ondismiss: () => reject(new Error('closed')) },
    })
    razorpay.open()
  })
}
