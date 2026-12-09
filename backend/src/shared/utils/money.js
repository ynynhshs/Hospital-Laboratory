// ==========================================
// MEDILINK
// MONEY UTILITIES
// ==========================================
// All monetary values are stored and validated internally as integer
// centavos (1 PHP = 100 centavos) to avoid floating-point rounding errors.
// Values are only converted to pesos for display.

const CURRENCY = 'PHP';
const CENTAVOS_PER_PESO = 100;

function isNonNegativeInteger(value) {
    return Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value) {
    return Number.isInteger(value) && value > 0;
}

// Convert a peso amount (number or numeric string) into integer centavos.
function pesosToCentavos(value) {
    const pesos = Number(value);

    if (!Number.isFinite(pesos)) {
        return null;
    }

    return Math.round(pesos * CENTAVOS_PER_PESO);
}

// Convert integer centavos into a peso amount.
function centavosToPesos(value) {
    if (!Number.isFinite(Number(value))) {
        return 0;
    }

    return Math.round(Number(value)) / CENTAVOS_PER_PESO;
}

// Format integer centavos as a Philippine peso string.
function formatCentavos(value) {
    return new Intl.NumberFormat('en-PH', {
        style: 'currency',
        currency: CURRENCY,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(centavosToPesos(value));
}

module.exports = {
    CURRENCY,
    CENTAVOS_PER_PESO,
    isNonNegativeInteger,
    isPositiveInteger,
    pesosToCentavos,
    centavosToPesos,
    formatCentavos
};
