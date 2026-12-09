
// Load environment variables.
require('dotenv').config();

// Import the Express application.


// Import the MongoDB connection function.
const connectDB = require('./config/database');

// Get the server port.
const PORT = Number.parseInt(process.env.PORT, 10) || 3000;

// Start the application only after MongoDB connects.
const startServer = async () => {
        try {
        await connectDB();

        // Ensure every laboratory test has a demonstration price.
        // Insert-only: existing prices are never changed or removed.
        // A pricing failure must not prevent the laboratory from serving.
        try {
            const {
                ensureDemoPricesForAllTests
            } = require('./modules/lab-pricing/laboratory-test-price.service');

            const pricingSummary = await ensureDemoPricesForAllTests();

            console.log('==========================================');
            console.log(' Laboratory Demonstration Pricing');
            console.log('==========================================');
            console.log(`Tests: ${pricingSummary.totalTests}`);
            console.log(`Prices Created: ${pricingSummary.created}`);
            console.log(`Already Priced: ${pricingSummary.alreadyPriced}`);
            console.log('Note: Demonstration rates only - not official hospital prices.');
            console.log('==========================================');
        } catch (pricingError) {
            console.error(
                'Laboratory pricing backfill failed (server will continue):',
                pricingError.message
            );
        }

        // Import Express only after MongoDB connects.
        const app = require('./app');

        const server = app.listen(PORT, '0.0.0.0', () => {
            console.log('==========================================');
            console.log(' MediLink Laboratory Backend');
            console.log('==========================================');
            console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
            console.log(`Server Bind Address: 0.0.0.0:${PORT}`);
            console.log('Health Check Path: /api/v1/health');
            console.log('Server Status: Running');
            console.log('==========================================');
        });

        server.on('error', (error) => {
            console.error('Backend server error:', error.message);
            process.exit(1);
        });

    } catch (error) {
        console.error('MediLink startup failed:', error.message);
        process.exit(1);
    }
};

startServer();
