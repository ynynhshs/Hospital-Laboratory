const crypto = require('node:crypto');

const LaboratoryTestPrice = require('./laboratory-test-price.model');
const TestCatalog = require('../test-catalog/test-catalog.model');
const AppError = require('../../shared/utils/app-error');

// ==========================================
// MEDILINK LABORATORY
// LABORATORY TEST PRICE SERVICE
// ==========================================
// Insert/update only. A price record is never deleted: changing a price
// supersedes the previous record so historical amounts stay reproducible.

// Demonstration base rates in integer centavos (PHP).
// These are NOT official hospital prices.
const DEMO_BASE_PRICE_CENTAVOS = {
    'Hematology': 35000,
    'Clinical Chemistry': 45000,
    'Microbiology': 65000,
    'Immunology': 85000,
    'Urinalysis': 15000,
    'Other': 25000
};

const DEMO_PRICE_STEP_CENTAVOS = 2500;
const DEMO_PRICE_STEPS = 20;

function isValidObjectId(value) {
    return (
        typeof value === 'string' &&
        /^[0-9a-fA-F]{24}$/.test(value)
    );
}

// Deterministic demonstration price: the same test always receives the same
// demo rate, so repeated backfills never produce conflicting amounts.
function computeDemoPriceCentavos(test) {
    const testCode = String(test?.testCode || '');
    const testName = String(test?.testName || '');
    const category = String(test?.category || 'Other');

    const basePrice =
        DEMO_BASE_PRICE_CENTAVOS[category] ??
        DEMO_BASE_PRICE_CENTAVOS.Other;

    const digest = crypto
        .createHash('sha256')
        .update(`${testCode}|${testName}`)
        .digest();

    const step = digest[0] % DEMO_PRICE_STEPS;

    return basePrice + step * DEMO_PRICE_STEP_CENTAVOS;
}

// ==========================================
// 1. ENSURE A SINGLE ACTIVE PRICE FOR A TEST
// ==========================================

// Creates the first active price for a test when none exists. A price that
// is already active is returned unchanged; nothing is overwritten.
async function createInitialPriceForTest(test, options = {}) {
    if (!test || !test._id) {
        throw new AppError('A valid laboratory test is required to assign a price.', 400);
    }

    const existingPrice = await LaboratoryTestPrice.findOne({
        test: test._id,
        status: 'active'
    });

    if (existingPrice) {
        return existingPrice;
    }

    const isDemonstration = options.isDemonstration !== false;

    const priceCentavos = options.priceCentavos !== undefined
        ? options.priceCentavos
        : computeDemoPriceCentavos(test);

    if (!Number.isInteger(priceCentavos) || priceCentavos < 0) {
        throw new AppError(
            'Price must be a non-negative integer amount in centavos.',
            400
        );
    }

    const latestPrice = await LaboratoryTestPrice
        .findOne({ test: test._id })
        .sort({ version: -1 })
        .select('version');

    const nextVersion = (latestPrice?.version || 0) + 1;

    try {
        return await LaboratoryTestPrice.create({
            test: test._id,
            testCode: test.testCode,
            testName: test.testName,
            currency: 'PHP',
            priceCentavos,
            isDemonstration,
            rateLabel: isDemonstration
                ? 'Demonstration rate - not an official hospital price.'
                : 'Configured laboratory rate.',
            status: 'active',
            version: nextVersion,
            effectiveFrom: new Date(),
            createdBy: options.createdBy || null,
            notes: isDemonstration
                ? 'Automatically assigned demonstration rate.'
                : 'Configured from the Test Catalog.'
        });
    } catch (error) {
        // A concurrent request may have created the active price first.
        if (error && error.code === 11000) {
            const concurrentPrice = await LaboratoryTestPrice.findOne({
                test: test._id,
                status: 'active'
            });

            if (concurrentPrice) {
                return concurrentPrice;
            }
        }

        throw error;
    }
}

async function ensurePriceForTest(test, options = {}) {
    return createInitialPriceForTest(test, {
        createdBy: options.createdBy
    });
}

// ==========================================
// 2. BACKFILL DEMO PRICES FOR EXISTING TESTS
// ==========================================

async function ensureDemoPricesForAllTests() {
    const tests = await TestCatalog
        .find({})
        .select('_id testCode testName category')
        .lean();

    if (tests.length === 0) {
        return { totalTests: 0, created: 0, alreadyPriced: 0 };
    }

    const pricedTestIds = await LaboratoryTestPrice.distinct('test', {
        status: 'active'
    });

    const pricedSet = new Set(pricedTestIds.map((id) => id.toString()));

    let created = 0;

    for (const test of tests) {
        if (pricedSet.has(test._id.toString())) {
            continue;
        }

        await ensurePriceForTest(test);
        created += 1;
    }

    return {
        totalTests: tests.length,
        created,
        alreadyPriced: tests.length - created
    };
}

// ==========================================
// 3. READ ACTIVE PRICES
// ==========================================

async function getActivePriceByTestId(testId) {
    if (!isValidObjectId(testId)) {
        throw new AppError('A valid laboratory test ID is required.', 400);
    }

    return LaboratoryTestPrice.findOne({
        test: testId,
        status: 'active'
    });
}

// Returns a Map of testId string -> active price document. Prices are
// created on demand for tests that do not have one yet.
async function getOrCreateActivePricesForTests(testIds) {
    const normalizedIds = Array.from(
        new Set(
            (Array.isArray(testIds) ? testIds : [])
                .filter((id) => isValidObjectId(String(id)))
                .map((id) => String(id).toLowerCase())
        )
    );

    if (normalizedIds.length === 0) {
        return new Map();
    }

    const tests = await TestCatalog
        .find({ _id: { $in: normalizedIds } })
        .select('_id testCode testName category')
        .lean();

    const activePrices = await LaboratoryTestPrice.find({
        test: { $in: tests.map((test) => test._id) },
        status: 'active'
    });

    const priceMap = new Map(
        activePrices.map((price) => [price.test.toString(), price])
    );

    for (const test of tests) {
        const testId = test._id.toString();

        if (!priceMap.has(testId)) {
            const price = await ensurePriceForTest(test);
            priceMap.set(testId, price);
        }
    }

    return priceMap;
}

async function listActivePrices(options = {}) {
    const page = Number(options.page ?? 1);
    const limit = Number(options.limit ?? 20);

    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new AppError('Invalid pagination settings.', 400);
    }

    const filter = { status: 'active' };

    if (options.search !== undefined && options.search !== '') {
        if (typeof options.search !== 'string' || !options.search.trim() || options.search.trim().length > 100) {
            throw new AppError('Invalid price search term.', 400);
        }

        const escaped = options.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const searchRegex = new RegExp(escaped, 'i');

        filter.$or = [
            { testCode: searchRegex },
            { testName: searchRegex }
        ];
    }

    const skip = (page - 1) * limit;

    const [prices, total] = await Promise.all([
        LaboratoryTestPrice.find(filter)
            .sort({ testCode: 1 })
            .skip(skip)
            .limit(limit),
        LaboratoryTestPrice.countDocuments(filter)
    ]);

    return {
        prices,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit) || 1
        }
    };
}

async function getPriceHistoryForTest(testId) {
    if (!isValidObjectId(testId)) {
        throw new AppError('A valid laboratory test ID is required.', 400);
    }

    const test = await TestCatalog.findById(testId).select('_id testCode testName');

    if (!test) {
        throw new AppError('Laboratory test not found.', 404);
    }

    const history = await LaboratoryTestPrice
        .find({ test: testId })
        .sort({ version: -1 });

    const activePrice = history.find((price) => price.status === 'active') || null;

    return {
        test,
        activePrice,
        history
    };
}

// ==========================================
// 4. RECORD A NEW PRICE (HISTORY PRESERVED)
// ==========================================

async function setTestPrice(testId, priceData, authenticatedUser) {
    if (!isValidObjectId(testId)) {
        throw new AppError('A valid laboratory test ID is required.', 400);
    }

    const priceCentavos = priceData?.priceCentavos;

    if (!Number.isInteger(priceCentavos) || priceCentavos < 0) {
        throw new AppError('Price must be a non-negative integer amount in centavos.', 400);
    }

    const test = await TestCatalog.findById(testId);

    if (!test) {
        throw new AppError('Laboratory test not found.', 404);
    }

    const previousPrice = await LaboratoryTestPrice.findOne({
        test: test._id,
        status: 'active'
    });

    // Recording the same rate again is a no-op; no duplicate history entry.
    if (previousPrice && previousPrice.priceCentavos === priceCentavos) {
        return { price: previousPrice, previousPrice: null, changed: false };
    }

    const latestPrice = await LaboratoryTestPrice
        .findOne({ test: test._id })
        .sort({ version: -1 })
        .select('version');

    const nextVersion = (latestPrice?.version || 0) + 1;

    // Supersede first because only one active price per test is allowed.
    if (previousPrice) {
        await LaboratoryTestPrice.updateOne(
            { _id: previousPrice._id, status: 'active' },
            {
                $set: {
                    status: 'superseded',
                    supersededAt: new Date()
                }
            }
        );
    }

    try {
        const price = await LaboratoryTestPrice.create({
            test: test._id,
            testCode: test.testCode,
            testName: test.testName,
            currency: 'PHP',
            priceCentavos,
            isDemonstration: false,
            rateLabel: 'Configured laboratory rate.',
            status: 'active',
            version: nextVersion,
            effectiveFrom: new Date(),
            createdBy: authenticatedUser?._id || authenticatedUser?.id || null,
            notes: typeof priceData?.reason === 'string'
                ? priceData.reason.trim().slice(0, 500)
                : ''
        });

        if (previousPrice) {
            await LaboratoryTestPrice.updateOne(
                { _id: previousPrice._id },
                { $set: { supersededBy: price._id } }
            );
        }

        return { price, previousPrice, changed: true };
    } catch (error) {
        // Never leave the test without an active price.
        if (previousPrice) {
            await LaboratoryTestPrice.updateOne(
                { _id: previousPrice._id, status: 'superseded' },
                {
                    $set: {
                        status: 'active',
                        supersededAt: null
                    }
                }
            );
        }

        throw error;
    }
}

module.exports = {
    computeDemoPriceCentavos,
    createInitialPriceForTest,
    ensurePriceForTest,
    ensureDemoPricesForAllTests,
    getActivePriceByTestId,
    getOrCreateActivePricesForTests,
    listActivePrices,
    getPriceHistoryForTest,
    setTestPrice
};
