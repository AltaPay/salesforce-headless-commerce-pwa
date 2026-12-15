/**
 * Apple Pay support for MarketPay (AltaPay Checkout API).
 *
 * Apple Pay is started in the shopper's browser through AltaPay's JS handler
 * (`AltaPayMethodHandlers.js`), not through a server-side redirect. The cartridge returns the
 * session token, session id and Checkout API method definition on the payment instrument of the
 * create-order response as `c_marketPayWallet`; this module turns that into a handler.
 *
 * See https://documentation.altapay.com/v2/Checkout-API/Integration/#applepay-flow
 */

export const APPLE_PAY_METHOD_ID = 'MARKETPAY_APPLEPAY'

const HANDLER_SCRIPT_PATH = '/checkout/v1/js/methods/AltaPayMethodHandlers.js'
const ALLOWED_HOST_SUFFIXES = ['.altapaysecure.com', '.market-pay.com']
const SCRIPT_ATTRIBUTE = 'data-altapay-method-handlers'

export const isApplePayMethodId = (methodId) => methodId === APPLE_PAY_METHOD_ID

/**
 * Returns the wallet data the cartridge adds to the payment instrument of the create-order
 * response, if any.
 * @param {object} order - The order returned by createOrder
 * @returns {{token: string, sessionId: string, method: object}|undefined}
 */
export const extractWalletData = (order) => {
    const wallet = order?.paymentInstruments?.[0]?.c_marketPayWallet
    return wallet?.token && wallet?.sessionId && wallet?.method ? wallet : undefined
}

/**
 * Builds the URL of the AltaPay handler script from the method's `onInitiatePaymentUrl`.
 * The host comes from a server response, so it is only accepted when it is an HTTPS
 * altapaysecure.com or market-pay.com host.
 */
export const getHandlerScriptUrl = (method) => {
    const initiateUrl = method?.jsMethodHandler?.data?.onInitiatePaymentUrl
    if (!initiateUrl) {
        throw new Error('Apple Pay method has no onInitiatePaymentUrl')
    }
    const url = new URL(initiateUrl)
    if (
        url.protocol !== 'https:' ||
        !ALLOWED_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix))
    ) {
        throw new Error(`Refusing to load Apple Pay handler from ${url.hostname}`)
    }
    return `${url.origin}${HANDLER_SCRIPT_PATH}`
}

/**
 * Loads AltaPay's method handler script once and resolves with the payment method factory.
 */
export const loadHandlerScript = (scriptUrl) =>
    new Promise((resolve, reject) => {
        const getFactory = () => window.AltaPayPaymentMethodFactory

        if (getFactory()) {
            resolve(getFactory())
            return
        }

        const onLoad = () =>
            getFactory()
                ? resolve(getFactory())
                : reject(new Error('AltaPayPaymentMethodFactory was not found after load'))

        let script = document.querySelector(`script[${SCRIPT_ATTRIBUTE}]`)
        if (!script) {
            script = document.createElement('script')
            script.type = 'module'
            script.src = scriptUrl
            script.setAttribute(SCRIPT_ATTRIBUTE, 'true')
            document.head.appendChild(script)
        }
        script.addEventListener('load', onLoad, {once: true})
        script.addEventListener(
            'error',
            () => reject(new Error('Failed to load Apple Pay handler')),
            {
                once: true
            }
        )
    })

/**
 * Creates the AltaPay Apple Pay handler for an order.
 *
 * NOTE: the AltaPay docs don't specify the shape of the `order` argument. This uses the
 * orderId / amount {value, currency} shape from their order helpers - verify it against your
 * AltaPay environment.
 */
export const createApplePayHandler = async ({wallet, order}) => {
    const factory = await loadHandlerScript(getHandlerScriptUrl(wallet.method))
    // The docs use both `createHandler` and `create` for this call.
    const create = factory.createHandler || factory.create
    if (typeof create !== 'function') {
        throw new Error('AltaPayPaymentMethodFactory has no createHandler')
    }

    return create.call(
        factory,
        wallet.token,
        wallet.sessionId,
        {
            orderId: order.orderNo,
            amount: {value: String(order.orderTotal), currency: order.currency}
        },
        wallet.method
    )
}

/**
 * Rejects if the promise has not settled in time, so a handler that never answers shows an
 * error instead of an endless spinner.
 */
export const withTimeout = (promise, label, ms = 15000) =>
    Promise.race([
        Promise.resolve(promise),
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Timed out after ${ms / 1000}s: ${label}`)), ms)
        )
    ])
