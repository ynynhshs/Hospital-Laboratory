const mongoose = require('mongoose');
const TestCatalog = require('./test-catalog.model');
const AppError = require('../../shared/utils/app-error');
const {
    createInitialPriceForTest,
    ensurePriceForTest,
    setTestPrice
} = require('../lab-pricing/laboratory-test-price.service');
const {
    getCategoryRules,
    matchesCategoryName,
    getCanonicalSpecimenType,
    LABORATORY_TEST_CATEGORIES
} = require('../../shared/constants/laboratory-test-categories');

// ==========================================
// CLASSIFICATION AND PRICE VALIDATION
// ==========================================

// A test name must relate to its category and the specimen type must be
// one of that category's specimen types. Returns the canonical specimen
// type spelling.
function validateTestClassification({ category, testName, specimenType }) {
    const rules = getCategoryRules(category);

    if (!rules) {
        throw new AppError(
            `Unsupported laboratory test category. Choose one of: ${LABORATORY_TEST_CATEGORIES.join(', ')}.`,
            400
        );
    }

    if (typeof testName !== 'string' || !testName.trim()) {
        throw new AppError('Test name is required.', 400);
    }

    if (!matchesCategoryName(category, testName)) {
        throw new AppError(
            `The test name "${testName.trim()}" is not related to the ${category} category. ` +
            'Choose a category that matches the test name.',
            400
        );
    }

    const canonicalSpecimenType = getCanonicalSpecimenType(
        category,
        specimenType
    );

    if (!canonicalSpecimenType) {
        throw new AppError(
            `Invalid specimen type for ${category}. Allowed specimen types: ${rules.specimenTypes.join(', ')}.`,
            400
        );
    }

    return canonicalSpecimenType;
}

function validatePriceCentavos(priceCentavos) {
    if (priceCentavos === undefined) {
        return;
    }

    if (!Number.isInteger(priceCentavos) || priceCentavos < 0) {
        throw new AppError(
            'Price must be a non-negative integer amount in centavos.',
            400
        );
    }
}

// Helper function to map categories to prefixes
function getCategoryPrefix(category) {
    const prefixes = {
        'Hematology': 'HEM',
        'Clinical Chemistry': 'CLN',
        'Microbiology': 'MIC',
        'Immunology': 'IMM',
        'Urinalysis': 'URN',
        'Other': 'OTH'
    };
    return prefixes[category] || 'TST';
}

// Helper function to generate the next Test Code
async function generateNextTestCode(category) {
    const prefix = getCategoryPrefix(category);
    const regex = new RegExp(`^${prefix}-\\d+$`);
    
    const lastTest = await TestCatalog.findOne({ testCode: regex }).sort({ testCode: -1 });

    if (!lastTest || !lastTest.testCode) {
        return `${prefix}-001`;
    }

    const match = lastTest.testCode.match(new RegExp(`${prefix}-(\\d+)`));
    if (!match) return `${prefix}-001`;

    const nextNumber = parseInt(match[1], 10) + 1;
    return `${prefix}-${nextNumber.toString().padStart(3, '0')}`;
}

// 1. Create a new test
async function createTest(testData, authenticatedUser) {
    if (!testData || typeof testData !== 'object' || Array.isArray(testData)) {
        throw new AppError('Laboratory test information is required.', 400);
    }

    const { priceCentavos, ...catalogData } = testData;

    validatePriceCentavos(priceCentavos);

    catalogData.specimenType = validateTestClassification(catalogData);
    catalogData.testCode = await generateNextTestCode(catalogData.category);

    const test = await TestCatalog.create(catalogData);

    // A price entered in the Test Catalog becomes the first configured price.
    // Without one, a demonstration price is assigned automatically. Any
    // pricing failure is logged: the test itself is already registered and
    // the startup backfill can assign a missing price later.
    try {
        if (priceCentavos !== undefined) {
            await createInitialPriceForTest(test, {
                priceCentavos,
                createdBy: authenticatedUser?._id || authenticatedUser?.id || null,
                isDemonstration: false
            });
        } else {
            await ensurePriceForTest(test);
        }
    } catch (error) {
        console.error(
            `Unable to assign a price to ${test.testCode}:`,
            error.message
        );
    }

    return test;
}

// 2. Get all tests with pagination and filters
async function searchTests(query) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const filter = {};

    if (query.search) {
        const searchRegex = new RegExp(query.search.trim(), 'i');
        filter.$or = [
            { testCode: searchRegex },
            { testName: searchRegex }
        ];
    }

    if (query.category) filter.category = query.category;
    if (query.status) filter.status = query.status;

    const [tests, total] = await Promise.all([
        TestCatalog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
        TestCatalog.countDocuments(filter)
    ]);

    return {
        tests,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit) || 1
        }
    };
}

// 3. Get a single test by ID
async function getTestById(testId) {
    if (!mongoose.isValidObjectId(testId)) {
        throw new AppError('Invalid test ID.', 400);
    }
    const test = await TestCatalog.findById(testId);
    if (!test) {
        throw new AppError('Laboratory test not found.', 404);
    }
    return test;
}

// 4. Update an existing test
async function updateTest(testId, updateData, authenticatedUser) {
    if (!mongoose.isValidObjectId(testId)) {
        throw new AppError('Invalid test ID.', 400);
    }

    if (!updateData || typeof updateData !== 'object' || Array.isArray(updateData)) {
        throw new AppError('Laboratory test update information is required.', 400);
    }

    const { priceCentavos, ...fields } = updateData;

    // Prevent the testCode from being changed on edit.
    delete fields.testCode;

    validatePriceCentavos(priceCentavos);

    const existingTest = await TestCatalog.findById(testId);

    if (!existingTest) {
        throw new AppError('Laboratory test not found.', 404);
    }

    // Only revalidate the classification when one of its fields changes.
    // This keeps legacy catalog records editable for unrelated updates.
    const classificationTouched = [
        'category',
        'testName',
        'specimenType'
    ].some((field) => Object.prototype.hasOwnProperty.call(fields, field));

    if (classificationTouched) {
        fields.specimenType = validateTestClassification({
            category: fields.category ?? existingTest.category,
            testName: fields.testName ?? existingTest.testName,
            specimenType: fields.specimenType ?? existingTest.specimenType
        });
    }

    const updatedTest = await TestCatalog.findByIdAndUpdate(
        testId,
        { $set: fields },
        { returnDocument: 'after', runValidators: true }
    );

    if (!updatedTest) {
        throw new AppError('Laboratory test not found.', 404);
    }

    // A changed price becomes a new price version; the previous price is
    // superseded and remains in the history.
    if (priceCentavos !== undefined) {
        await setTestPrice(
            testId,
            {
                priceCentavos,
                reason: 'Price updated from the Test Catalog form.'
            },
            authenticatedUser
        );
    }

    // A test that has no price yet (for example a legacy record) receives a
    // demonstration price. An existing price is never changed here.
    if (updatedTest.status === 'active') {
        try {
            await ensurePriceForTest(updatedTest);
        } catch (error) {
            console.error(
                `Unable to ensure a demonstration price for ${updatedTest.testCode}:`,
                error.message
            );
        }
    }

    return updatedTest;
}

module.exports = {
    createTest,
    searchTests,
    getTestById,
    updateTest // <-- Export the new function
};