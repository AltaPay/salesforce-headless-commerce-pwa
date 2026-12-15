import React, {useEffect, useRef, useState} from 'react'
import PropTypes from 'prop-types'
import {FormattedMessage} from 'react-intl'
import {
    Alert,
    AlertIcon,
    Box,
    Button,
    Container,
    Heading,
    Stack,
    Text
} from '@salesforce/retail-react-app/app/components/shared/ui'
import useNavigation from '@salesforce/retail-react-app/app/hooks/use-navigation'
import {createApplePayHandler, withTimeout} from '../../utils/marketpay-applepay'

/**
 * Shown after the order has been created for an Apple Pay payment. Checks that Apple Pay is
 * available through the AltaPay handler, then tries to open the Apple Pay sheet right away. Safari
 * only allows that from a user gesture, which has usually expired by now, so if it refuses the
 * shopper starts the payment with the button instead.
 *
 * Once the payment is initiated, AltaPay completes it through the callbacks configured on the
 * session, which send the shopper to the usual success/failure URLs.
 */
const MarketPayApplePay = ({wallet, order}) => {
    const navigate = useNavigation()
    const handlerRef = useRef()
    const [status, setStatus] = useState('loading') // loading | ready | unavailable | paying | initiated | error
    const [errorMessage, setErrorMessage] = useState('')

    // Opens the Apple Pay sheet. Must run synchronously (no awaiting before onInitiatePayment),
    // or Safari drops the user gesture. `onFail` handles a refusal, which can be thrown
    // synchronously or returned as a rejected promise.
    const startPayment = (onFail) => {
        setStatus('paying')
        try {
            handlerRef.current
                .onInitiatePayment()
                .then(() => setStatus('initiated'))
                .catch(onFail)
        } catch (e) {
            onFail(e)
        }
    }

    const showError = (e) => {
        console.error('MarketPay Apple Pay: onInitiatePayment failed', e)
        setErrorMessage([e?.errorCode, e?.message].filter(Boolean).join(': '))
        setStatus('error')
    }

    useEffect(() => {
        let cancelled = false
        const prepare = async () => {
            try {
                // Per the AltaPay ApplePay flow: create the handler, then call onInitiatePayment().
                const handler = await withTimeout(
                    createApplePayHandler({wallet, order}),
                    'loading the handler script / createHandler'
                )
                // The handler's onInitiatePayment() rejects with 313008 unless onRenderCheck() has
                // succeeded first (it loads Apple's SDK and checks Apple Pay availability).
                try {
                    await withTimeout(handler.onRenderCheck(), 'onRenderCheck')
                } catch (e) {
                    // The handler's check is strict (it needs an active card for the merchant ID).
                    // If the browser still supports Apple Pay, let the shopper try: Apple Pay itself
                    // will then offer to set up a card if needed.
                    if (e?.errorCode === 313008 && window.ApplePaySession?.canMakePayments?.()) {
                        console.warn('MarketPay Apple Pay: strict availability check failed', e)
                        handler.renderChecked = true
                    } else {
                        throw e
                    }
                }
                if (!cancelled) {
                    handlerRef.current = handler
                    // Try once without a click. If Safari refuses, fall back to the button.
                    startPayment((e) => {
                        console.info('MarketPay Apple Pay: automatic start not allowed', e)
                        setStatus('ready')
                    })
                }
            } catch (e) {
                console.error('MarketPay Apple Pay: could not create handler', e)
                if (!cancelled) {
                    setErrorMessage(
                        [e?.errorCode, e?.message].filter(Boolean).join(': ') || String(e)
                    )
                    setStatus('unavailable')
                }
            }
        }
        prepare()
        return () => {
            cancelled = true
        }
    }, [wallet, order])

    const onPay = () => startPayment(showError)

    const goToOrder = () => navigate(`/checkout/confirmation/${order.orderNo}`)

    return (
        <Container variant="form" py={16}>
            <Stack spacing={6}>
                <Heading as="h1" fontSize="2xl" textAlign="center">
                    <FormattedMessage defaultMessage="Pay with Apple Pay" id="apple_pay.title" />
                </Heading>
                <Text textAlign="center">
                    <FormattedMessage
                        defaultMessage="Your order {orderNo} has been created. Complete the payment to confirm it."
                        id="apple_pay.message.order_created"
                        values={{orderNo: order.orderNo}}
                    />
                </Text>

                {status === 'unavailable' && (
                    <Alert status="warning" variant="left-accent">
                        <AlertIcon />
                        <FormattedMessage
                            defaultMessage="Apple Pay isn't available on this device or browser."
                            id="apple_pay.message.unavailable"
                        />
                        {errorMessage && (
                            <Text as="span" ml={2} fontSize="sm" color="gray.600">
                                ({errorMessage})
                            </Text>
                        )}
                    </Alert>
                )}

                {status === 'error' && (
                    <Alert status="error" variant="left-accent">
                        <AlertIcon />
                        {errorMessage || (
                            <FormattedMessage
                                defaultMessage="The Apple Pay payment could not be started."
                                id="apple_pay.message.error"
                            />
                        )}
                    </Alert>
                )}

                <Box>
                    {(status === 'loading' || status === 'ready' || status === 'paying') && (
                        <Button
                            w="full"
                            onClick={onPay}
                            isDisabled={status === 'loading'}
                            isLoading={status === 'loading' || status === 'paying'}
                            data-testid="sf-checkout-apple-pay-btn"
                        >
                            <FormattedMessage
                                defaultMessage="Pay with Apple Pay"
                                id="apple_pay.button.pay"
                            />
                        </Button>
                    )}
                    {status === 'error' && (
                        <Button w="full" onClick={onPay}>
                            <FormattedMessage
                                defaultMessage="Try again"
                                id="apple_pay.button.retry"
                            />
                        </Button>
                    )}
                    {status === 'initiated' && (
                        <Button w="full" onClick={onPay}>
                            <FormattedMessage
                                defaultMessage="Pay with Apple Pay"
                                id="apple_pay.button.pay"
                            />
                        </Button>
                    )}
                    {status === 'unavailable' && (
                        <Button w="full" variant="outline" onClick={goToOrder}>
                            <FormattedMessage
                                defaultMessage="View order status"
                                id="apple_pay.button.view_order"
                            />
                        </Button>
                    )}
                </Box>
            </Stack>
        </Container>
    )
}

MarketPayApplePay.propTypes = {
    /** `c_marketPayWallet` from the create-order response */
    wallet: PropTypes.shape({
        token: PropTypes.string.isRequired,
        sessionId: PropTypes.string.isRequired,
        method: PropTypes.object.isRequired
    }).isRequired,
    /** The order returned by createOrder */
    order: PropTypes.object.isRequired
}

export default MarketPayApplePay
