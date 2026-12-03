const express = require('express');
const router = express.Router();
const prisma = require('../prismaClient');
const { verifyToken, requireRole } = require('../middleware/auth');

const PUBLIC_SETTING_SELECT = {
    allowVoice: true,
    allowFile: true,
    allowLocation: true,
    allowVideoCall: true
};

// GET /api/settings
// Public route: returns ONLY explicitly approved client-safe feature flags
router.get('/', async (req, res) => {
    try {
        let settings = await prisma.systemSetting.findUnique({
            where: { id: 'global' },
            select: PUBLIC_SETTING_SELECT
        });
        if (!settings) {
            settings = await prisma.systemSetting.create({
                data: { id: 'global' },
                select: PUBLIC_SETTING_SELECT
            });
        }
        res.json({
            allowVoice: Boolean(settings.allowVoice),
            allowFile: Boolean(settings.allowFile),
            allowLocation: Boolean(settings.allowLocation),
            allowVideoCall: Boolean(settings.allowVideoCall)
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// PUT /api/settings
// Master Admin route to update global feature toggles
router.put('/', verifyToken, requireRole('MASTER_ADMIN'), async (req, res) => {
    try {
        const { allowVoice, allowFile, allowLocation, allowVideoCall } = req.body;
        
        let settings = await prisma.systemSetting.findUnique({ where: { id: 'global' } });
        if (!settings) {
            settings = await prisma.systemSetting.create({
                data: { id: 'global' }
            });
        }

        const updated = await prisma.systemSetting.update({
            where: { id: 'global' },
            data: {
                allowVoice: allowVoice !== undefined ? Boolean(allowVoice) : settings.allowVoice,
                allowFile: allowFile !== undefined ? Boolean(allowFile) : settings.allowFile,
                allowLocation: allowLocation !== undefined ? Boolean(allowLocation) : settings.allowLocation,
                allowVideoCall: allowVideoCall !== undefined ? Boolean(allowVideoCall) : settings.allowVideoCall
            },
            select: PUBLIC_SETTING_SELECT
        });

        res.json(updated);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
