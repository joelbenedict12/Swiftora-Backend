import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { authenticate, AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/error.js';
import axios from 'axios';

const router = Router();
router.use(authenticate);

const ConnectDelhiverySchema = z.object({
  apiKey: z.string().min(10),
  clientId: z.string().optional(),
});

// Connect Delhivery account
router.post('/delhivery/connect', async (req: AuthRequest, res, next) => {
  try {
    const data = ConnectDelhiverySchema.parse(req.body);

    if (!req.user!.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    // Test credentials by making a test API call
    try {
      const testClient = axios.create({
        baseURL: 'https://track.delhivery.com',
        headers: {
          'Authorization': `Token ${data.apiKey}`,
        },
      });

      // Try to fetch a sample endpoint to verify key
      await testClient.get('/api/v1/packages/json/?waybill=TEST');
    } catch (error: any) {
      if (error.response?.status === 401) {
        throw new AppError(401, 'Invalid Delhivery API key');
      }
      // If 404 or other error, key might still be valid (TEST waybill doesn't exist)
    }

    await prisma.merchant.update({
      where: { id: req.user!.merchantId },
      data: {
        delhiveryApiKey: data.apiKey,
        delhiveryClientId: data.clientId,
        delhiveryEnabled: true,
      },
    });

    res.json({
      success: true,
      message: 'Delhivery account connected successfully'
    });
  } catch (error) {
    next(error);
  }
});

// Disconnect Delhivery account
router.post('/delhivery/disconnect', async (req: AuthRequest, res, next) => {
  try {
    if (!req.user!.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    await prisma.merchant.update({
      where: { id: req.user!.merchantId },
      data: {
        delhiveryApiKey: null,
        delhiveryClientId: null,
        delhiveryEnabled: false,
      },
    });

    res.json({
      success: true,
      message: 'Delhivery account disconnected'
    });
  } catch (error) {
    next(error);
  }
});

// Get integration status
router.get('/delhivery/status', async (req: AuthRequest, res, next) => {
  try {
    if (!req.user!.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    const merchant = await prisma.merchant.findUnique({
      where: { id: req.user!.merchantId },
      select: {
        delhiveryEnabled: true,
        delhiveryLastSync: true,
        delhiveryClientId: true,
      },
    });

    res.json({
      connected: merchant?.delhiveryEnabled || false,
      lastSync: merchant?.delhiveryLastSync,
      clientId: merchant?.delhiveryClientId,
    });
  } catch (error) {
    next(error);
  }
});

// Test Delhivery API connection
router.get('/delhivery/test', async (req: AuthRequest, res, next) => {
  try {
    if (!req.user!.merchantId) {
      return res.status(400).json({ error: 'Merchant account required' });
    }

    const merchant = await prisma.merchant.findUnique({
      where: { id: req.user!.merchantId },
      select: {
        delhiveryApiKey: true,
        delhiveryEnabled: true,
      },
    });

    if (!merchant?.delhiveryEnabled || !merchant?.delhiveryApiKey) {
      return res.json({
        connected: false,
        error: 'Delhivery not connected. Please add your API key in Settings > Integrations.'
      });
    }

    // Test the API with a simple request
    try {
      const testClient = axios.create({
        baseURL: 'https://track.delhivery.com',
        headers: {
          'Authorization': `Token ${merchant.delhiveryApiKey}`,
          'Content-Type': 'application/json',
        },
      });

      // Try to check pincode (simple test)
      const response = await testClient.get('/c/api/pin-codes/json/?filter_codes=560068');

      return res.json({
        connected: true,
        apiKeyValid: true,
        testResponse: response.data,
        message: 'Delhivery API is working!'
      });
    } catch (apiError: any) {
      return res.json({
        connected: false,
        apiKeyValid: false,
        error: apiError.response?.data || apiError.message,
        status: apiError.response?.status,
        message: 'Delhivery API returned an error'
      });
    }
  } catch (error) {
    next(error);
  }
});

// Note: Delhivery does NOT provide order syncing functionality
// Orders are created locally in Swiftora, then shipments are created in Delhivery
// Tracking updates come via webhooks

// Get all orders (including synced ones)
router.get('/orders/all', async (req: AuthRequest, res, next) => {
  try {
    if (!req.user!.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    const { page = '1', limit = '50', source } = req.query;

    const where: any = {
      merchantId: req.user!.merchantId,
    };

    // Filter by source if specified
    if (source === 'swiftora') {
      // Orders created through our system (have userId)
      where.userId = { not: null };
    } else if (source === 'delhivery') {
      // Orders synced from Delhivery (no userId)
      where.userId = null;
    }

    const skip = (parseInt(page as string) - 1) * parseInt(limit as string);
    const take = parseInt(limit as string);

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          warehouse: {
            select: { name: true },
          },
        },
      }),
      prisma.order.count({ where }),
    ]);

    res.json({
      orders,
      pagination: {
        total,
        page: parseInt(page as string),
        limit: parseInt(limit as string),
        totalPages: Math.ceil(total / parseInt(limit as string)),
      },
    });
  } catch (error) {
    next(error);
  }
});

export const integrationsRouter = router;
