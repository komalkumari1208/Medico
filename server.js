// server.js - ADVANCED VERSION
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const axios = require('axios');

const app = express();
const PORT = 3000;

// --- CONFIGURATION ---
const MONGO_URI = 'mongodb+srv://komalpatil0403_db_user:Q5d1ox2Q5TnPPFBG@cluster0.jnyiiqt.mongodb.net/test?retryWrites=true&w=majority&appName=Cluster0';
const JWT_SECRET = 'your-super-secret-key-that-should-be-long-and-random'; // Change this to a long random string
const WEATHER_API_KEY = 'dde6054484ee43f282b173949251110'; // Get a free key from OpenWeatherMap

// --- MIDDLEWARE ---
app.use(cors());
app.use(express.json());

// --- DATABASE CONNECTION ---
mongoose.connect(MONGO_URI)
  .then(() => console.log('Successfully connected to MongoDB!'))
  .catch(err => console.error('Database connection error:', err));

// --- MONGOOSE SCHEMAS ---

const userSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true, lowercase: true },
    password: { type: String, required: true }
});

const profileSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, default: '' },
    age: { type: Number },
    gender: { type: String },
    weight: { type: Number }, // in kg
    height: { type: Number }, // in cm
    bmi: { type: Number }
});

const historySchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    symptoms: [String],
    diagnosis: [{
        illness: String,
        score: Number
    }],
    environmentalData: {
        temperature: Number,
        humidity: Number,
        weather: String
    },
    timestamp: { type: Date, default: Date.now }
});

const illnessSchema = new mongoose.Schema({
    name: { type: String, required: true },
    symptoms: [String],
    data: {
        severity: String,
        advice: String,
        diet_eat: String,
        diet_avoid: String
    }
});

const User = mongoose.model('User', userSchema);
const Profile = mongoose.model('Profile', profileSchema);
const History = mongoose.model('History', historySchema);
const Illness = mongoose.model('Illness', illnessSchema);


// --- AUTHENTICATION MIDDLEWARE ---
const authMiddleware = (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ message: 'Authentication failed: No token provided.' });
    }
    const token = authHeader.split(' ')[1];
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        req.user = { userId: decoded.userId }; // Add user ID to the request object
        next();
    } catch (error) {
        res.status(401).json({ message: 'Authentication failed: Invalid token.' });
    }
};

// --- API ENDPOINTS ---

// == AUTHENTICATION ==
app.post('/api/signup', async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({ message: 'Email and password are required.' });
        }

        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(409).json({ message: 'User already exists.' });
        }

        const hashedPassword = await bcrypt.hash(password, 12);
        const newUser = new User({ email, password: hashedPassword });
        await newUser.save();

        // Create a blank profile for the new user
        const newProfile = new Profile({ userId: newUser._id });
        await newProfile.save();

        res.status(201).json({ message: 'User created successfully.' });
    } catch (error) {
        res.status(500).json({ message: 'Server error during signup.' });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const user = await User.findOne({ email });
        if (!user) {
            return res.status(401).json({ message: 'Invalid credentials.' });
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(401).json({ message: 'Invalid credentials.' });
        }

        const token = jwt.sign({ userId: user._id }, JWT_SECRET, { expiresIn: '24h' });
        res.json({ success: true, token, email: user.email });
    } catch (error) {
        res.status(500).json({ message: 'Server error during login.' });
    }
});

// == PROFILE (Protected Route) ==
app.get('/api/profile', authMiddleware, async (req, res) => {
    try {
        const profile = await Profile.findOne({ userId: req.user.userId });
        if (!profile) {
            return res.status(404).json({ message: 'Profile not found.' });
        }
        res.json(profile);
    } catch (error) {
        res.status(500).json({ message: 'Server error fetching profile.' });
    }
});

app.post('/api/profile', authMiddleware, async (req, res) => {
    try {
        const profileData = req.body;
        const updatedProfile = await Profile.findOneAndUpdate(
            { userId: req.user.userId },
            profileData,
            { new: true, upsert: true } // `new` returns the updated doc, `upsert` creates if not found
        );
        res.json({ success: true, profile: updatedProfile });
    } catch (error) {
        res.status(500).json({ message: 'Server error saving profile.' });
    }
});

// == HISTORY & DIAGNOSIS (Protected Routes) ==
app.get('/api/history', authMiddleware, async (req, res) => {
    try {
        const history = await History.find({ userId: req.user.userId }).sort({ timestamp: -1 });
        res.json(history);
    } catch (error) {
        res.status(500).json({ message: 'Server error fetching history.' });
    }
});

app.post('/api/diagnose', authMiddleware, async (req, res) => {
    const { symptoms, location } = req.body; // Location can be { lat, lon }
    if (!symptoms || !Array.isArray(symptoms)) {
        return res.status(400).json({ error: 'Invalid symptoms array.' });
    }

    // 1. Analyze Symptoms
    const analysisResults = await analyzeSymptoms(symptoms);

    // 2. Fetch Environmental Data (Optional)
    let environmentalData = {};
    if (location && WEATHER_API_KEY !== 'YOUR_OPENWEATHERMAP_API_KEY') {
       try {
    const weatherUrl = `https://api.weatherapi.com/v1/current.json?key=${WEATHER_API_KEY}&q=${location.lat},${location.lon}`;
    const response = await axios.get(weatherUrl);
    environmentalData = {
        temperature: response.data.current.temp_c,
        humidity: response.data.current.humidity,
        weather: response.data.current.condition.text
    };
} catch (error) {
    console.error("Could not fetch weather data:", error.message);
}
    }

    // 3. Save to History
    const historyEntry = new History({
        userId: req.user.userId,
        symptoms: symptoms,
        diagnosis: analysisResults.map(r => ({ illness: r.illness, score: r.score })),
        environmentalData
    });
    await historyEntry.save();
    
    // 4. Send back diagnosis
    res.json(analysisResults);
});

async function analyzeSymptoms(selectedSymptoms) {
    const formattedSymptoms = selectedSymptoms.map(symptom => symptom.replace(/ /g, '_'));
    const results = [];
    const symptomSet = new Set(formattedSymptoms);
    try {
        const potentialIllnesses = await Illness.find({ symptoms: { $in: formattedSymptoms } });
        for (const illness of potentialIllnesses) {
            let matchCount = 0;
            illness.symptoms.forEach(symptom => {
                if (symptomSet.has(symptom)) matchCount++;
            });
            const score = illness.symptoms.length > 0 ? Math.round((matchCount / illness.symptoms.length) * 100) : 0;
            if (score >= 20) {
                results.push({ illness: illness.name, score, data: illness.data });
            }
        }
        results.sort((a, b) => b.score - a.score);
        return results;
    } catch (error) {
        console.error("Error querying illnesses:", error);
        return [];
    }
}

// == NEW ADVANCED ENDPOINTS (Protected) ==

// For "Health Journey" Timeline
app.get('/api/timeline', authMiddleware, async (req, res) => {
    try {
        const timelineData = await History.find({ userId: req.user.userId }).sort({ timestamp: -1 });
        res.json(timelineData);
    } catch (error) {
        res.status(500).json({ message: 'Server error fetching timeline.' });
    }
});

// For Symptom Frequency Tracking
app.get('/api/analytics/symptom-frequency', authMiddleware, async (req, res) => {
    try {
        const symptomFrequency = await History.aggregate([
            { $match: { userId: new mongoose.Types.ObjectId(req.user.userId) } }, // Match user
            { $unwind: '$symptoms' }, // Deconstruct the symptoms array
            { $group: { _id: '$symptoms', count: { $sum: 1 } } }, // Group by symptom and count
            { $sort: { count: -1 } }, // Sort by most frequent
            { $project: { _id: 0, symptom: '$_id', count: '$count' } } // Rename fields for clarity
        ]);
        res.json(symptomFrequency);
    } catch (error) {
        res.status(500).json({ message: 'Server error calculating symptom frequency.' });
    }
});

// For Symptom Correlation Engine
app.get('/api/analytics/symptom-correlations', authMiddleware, async (req, res) => {
    try {
        const history = await History.find({ userId: req.user.userId }).sort({ timestamp: 'asc' });
        const coOccurrences = {};
        
        // This is a simplified correlation logic.
        // It counts how many times pairs of symptoms appear in the SAME entry.
        for (const entry of history) {
            const symptoms = entry.symptoms;
            for (let i = 0; i < symptoms.length; i++) {
                for (let j = i + 1; j < symptoms.length; j++) {
                    // Create a sorted key to avoid duplicate pairs (e.g., fever-headache is same as headache-fever)
                    const key = [symptoms[i], symptoms[j]].sort().join('-');
                    coOccurrences[key] = (coOccurrences[key] || 0) + 1;
                }
            }
        }

        // Convert to an array, filter for pairs that occur more than once, and sort
        const correlations = Object.entries(coOccurrences)
            .map(([pair, count]) => ({ pair: pair.split('-'), count }))
            .filter(item => item.count > 1)
            .sort((a, b) => b.count - a.count);
        
        res.json(correlations);
    } catch (error) {
        res.status(500).json({ message: 'Server error calculating correlations.' });
    }
});


// --- START THE SERVER ---
app.listen(PORT, () => {
    console.log(`Medico AI Server is running on http://localhost:${PORT}`);
});