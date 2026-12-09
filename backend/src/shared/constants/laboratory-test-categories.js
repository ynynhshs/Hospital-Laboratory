// ==========================================
// MEDILINK LABORATORY
// LABORATORY TEST CLASSIFICATION RULES
// ==========================================
// Shared by the Test Catalog API (validation) and exposed to the frontend
// so the specimen-type choices always match the selected category.
//
// A test name must relate to its category and a specimen type must belong
// to the selected category. This prevents nonsensical combinations such as
// "Complete Blood Count" filed under Urinalysis with a Blood specimen.

const LABORATORY_TEST_CATEGORY_RULES = {
    Hematology: {
        specimenTypes: [
            'EDTA Whole Blood',
            'Whole Blood',
            'Capillary Blood',
            'Sodium Citrate Plasma',
            'Blood Smear'
        ],
        nameKeywords: [
            'blood',
            'cbc',
            'complete blood count',
            'hemoglobin',
            'hematocrit',
            'platelet',
            'wbc',
            'rbc',
            'white blood',
            'red blood',
            'differential',
            'esr',
            'erythrocyte',
            'leukocyte',
            'coagulation',
            'prothrombin',
            'ptt',
            'inr',
            'fibrinogen',
            'reticulocyte',
            'blood typing',
            'abo',
            'rh',
            'smear',
            'mcv',
            'mch',
            'mchc',
            'hematology'
        ]
    },

    'Clinical Chemistry': {
        specimenTypes: [
            'Serum',
            'Heparinized Plasma',
            'Plasma',
            'Whole Blood',
            'Random Urine',
            '24-Hour Urine'
        ],
        nameKeywords: [
            'glucose',
            'fbs',
            'rbs',
            'hba1c',
            'cholesterol',
            'lipid',
            'triglyceride',
            'hdl',
            'ldl',
            'creatinine',
            'urea',
            'bun',
            'uric acid',
            'electrolyte',
            'sodium',
            'potassium',
            'chloride',
            'calcium',
            'magnesium',
            'phosphorus',
            'albumin',
            'protein',
            'bilirubin',
            'ast',
            'alt',
            'sgpt',
            'sgot',
            'alkaline phosphatase',
            'amylase',
            'lipase',
            'troponin',
            'lactate',
            'ammonia',
            'chemistry'
        ]
    },

    Microbiology: {
        specimenTypes: [
            'Sputum',
            'Stool',
            'Urine',
            'Wound Swab',
            'Throat Swab',
            'Nasal Swab',
            'Blood Culture',
            'CSF',
            'Other'
        ],
        nameKeywords: [
            'culture',
            'gram stain',
            'stain',
            'sensitivity',
            'antibiotic',
            'bacteria',
            'bacterial',
            'fungal',
            'fungi',
            'afb',
            'koh',
            'microbiology',
            'smear',
            'wound',
            'sputum',
            'stool',
            'urine culture',
            'blood culture',
            'csf',
            'throat',
            'nasal',
            'swab',
            'parasite',
            'o&p',
            'occult blood'
        ]
    },

    Immunology: {
        specimenTypes: [
            'Serum',
            'Plasma',
            'Whole Blood',
            'Urine'
        ],
        nameKeywords: [
            'dengue',
            'hiv',
            'hepatitis',
            'hbsag',
            'anti-hcv',
            'rheumatoid',
            'crp',
            'c-reactive',
            'antibody',
            'antigen',
            'serology',
            'ige',
            'igg',
            'igm',
            'complement',
            'vdrl',
            'rpr',
            'tpha',
            'pregnancy',
            'hcg',
            'immunology',
            'tumor marker',
            'psa',
            'cea',
            'afp'
        ]
    },

    Urinalysis: {
        specimenTypes: [
            'Midstream Urine',
            'Random Urine',
            'First Morning Urine',
            '24-Hour Urine',
            'Catheter Urine'
        ],
        nameKeywords: [
            'urinalysis',
            'urine',
            'ua',
            'microscopic',
            'dipstick',
            'urobilinogen',
            'nitrite',
            'leukocyte esterase',
            'specific gravity',
            'ketone',
            'proteinuria',
            'pregnancy test',
            'hcg'
        ]
    },

    Other: {
        specimenTypes: [
            'Whole Blood',
            'Serum',
            'Plasma',
            'Urine',
            'Sputum',
            'Stool',
            'Swab',
            'Other'
        ],
        // Free-form category: any test name is allowed.
        nameKeywords: []
    }
};

const LABORATORY_TEST_CATEGORIES = Object.keys(
    LABORATORY_TEST_CATEGORY_RULES
);

function getCategoryRules(category) {
    return LABORATORY_TEST_CATEGORY_RULES[category] || null;
}

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function keywordMatches(normalizedTestName, keyword) {
    const normalizedKeyword = String(keyword).toLowerCase();

    // Short abbreviations (UA, PT, AFB...) must match as whole words to
    // avoid accidental matches inside unrelated words.
    if (normalizedKeyword.length <= 3) {
        const pattern = new RegExp(
            `(^|[^a-z0-9])${escapeRegExp(normalizedKeyword)}([^a-z0-9]|$)`,
            'i'
        );

        return pattern.test(normalizedTestName);
    }

    return normalizedTestName.includes(normalizedKeyword);
}

function matchesCategoryName(category, testName) {
    const rules = getCategoryRules(category);

    if (!rules || typeof testName !== 'string' || !testName.trim()) {
        return false;
    }

    if (rules.nameKeywords.length === 0) {
        return true;
    }

    const normalizedTestName = testName.trim().toLowerCase();

    return rules.nameKeywords.some((keyword) =>
        keywordMatches(normalizedTestName, keyword)
    );
}

function getCanonicalSpecimenType(category, specimenType) {
    const rules = getCategoryRules(category);

    if (!rules || typeof specimenType !== 'string') {
        return null;
    }

    const normalized = specimenType.trim().toLowerCase();

    return rules.specimenTypes.find(
        (type) => type.toLowerCase() === normalized
    ) || null;
}

module.exports = {
    LABORATORY_TEST_CATEGORY_RULES,
    LABORATORY_TEST_CATEGORIES,
    getCategoryRules,
    matchesCategoryName,
    getCanonicalSpecimenType
};
