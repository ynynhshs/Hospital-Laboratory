const {
    listActivePrices,
    getPriceHistoryForTest,
    ensureDemoPricesForAllTests,
    setTestPrice
} = require('./laboratory-test-price.service');
const { logActivity } = require('../audit-logs/audit-log.service');

// ==========================================
// MEDILINK LABORATORY
// LABORATORY TEST PRICE CONTROLLER
// ==========================================

async function listPricesController(req, res, next) {
    try {
        const result = await listActivePrices(req.query);

        return res.status(200).json({
            success: true,
            message: 'Laboratory test prices retrieved successfully.',
            data: {
                prices: result.prices,
                pagination: result.pagination,
                currency: 'PHP',
                priceNotice: 'All automatically assigned rates are demonstration rates, not official hospital prices.'
            }
        });
    } catch (error) {
        return next(error);
    }
}

async function getPriceHistoryController(req, res, next) {
    try {
        const result = await getPriceHistoryForTest(req.params.testId);

        return res.status(200).json({
            success: true,
            message: 'Laboratory test price history retrieved successfully.',
            data: {
                test: result.test,
                activePrice: result.activePrice,
                history: result.history,
                currency: 'PHP'
            }
        });
    } catch (error) {
        return next(error);
    }
}

async function backfillPricesController(req, res, next) {
    try {
        const summary = await ensureDemoPricesForAllTests();

        await logActivity(
            req.user.username,
            req.user.role,
            'BACKFILL_TEST_PRICES',
            'Laboratory Pricing',
            `Ensured demonstration prices for all laboratory tests (created=${summary.created}, alreadyPriced=${summary.alreadyPriced}).`,
            req.ip
        );

        return res.status(200).json({
            success: true,
            message: 'Demonstration prices are available for all laboratory tests.',
            data: { summary }
        });
    } catch (error) {
        return next(error);
    }
}

async function setPriceController(req, res, next) {
    try {
        const result = await setTestPrice(
            req.params.testId,
            req.body,
            req.user
        );

        if (result.changed) {
            await logActivity(
                req.user.username,
                req.user.role,
                'UPDATE_TEST_PRICE',
                'Laboratory Pricing',
                `Recorded a new price for ${result.price.testCode} (${result.price.priceCentavos} centavos, version ${result.price.version}).`,
                req.ip
            );
        }

        return res.status(200).json({
            success: true,
            message: result.changed
                ? 'Laboratory test price recorded successfully.'
                : 'The laboratory test already uses this price.',
            data: {
                price: result.price,
                previousPrice: result.previousPrice,
                changed: result.changed,
                currency: 'PHP'
            }
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = {
    listPricesController,
    getPriceHistoryController,
    backfillPricesController,
    setPriceController
};
