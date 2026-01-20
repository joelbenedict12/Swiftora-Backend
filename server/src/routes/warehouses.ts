import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { authenticate, AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/error.js';
import { delhivery } from '../services/delhivery.js';

const router = Router();

router.use(authenticate);

const CreateWarehouseSchema = z.object({
  name: z.string(),
  contactPerson: z.string().optional(),
  phone: z.string(),
  email: z.string().email().optional(),
  address: z.string(),
  city: z.string(),
  state: z.string(),
  pincode: z.string(),
  isDefault: z.boolean().optional(),
  syncToDelhivery: z.boolean().optional().default(true),
});

// List warehouses
router.get('/', async (req: AuthRequest, res, next) => {
  try {
    // Handle users without merchantId
    if (!req.user?.merchantId) {
      return res.json([]);
    }

    const warehouses = await prisma.warehouse.findMany({
      where: {
        merchantId: req.user.merchantId,
        isActive: true,
      },
      orderBy: [
        { isDefault: 'desc' },
        { name: 'asc' },
      ],
    });

    res.json(warehouses);
  } catch (error) {
    next(error);
  }
});

// Get single warehouse
router.get('/:id', async (req: AuthRequest, res, next) => {
  try {
    const warehouse = await prisma.warehouse.findFirst({
      where: {
        id: req.params.id,
        merchantId: req.user!.merchantId!,
      },
    });

    if (!warehouse) {
      throw new AppError(404, 'Warehouse not found');
    }

    res.json(warehouse);
  } catch (error) {
    next(error);
  }
});

// Create warehouse
router.post('/', async (req: AuthRequest, res, next) => {
  try {
    const data = CreateWarehouseSchema.parse(req.body);

    if (!req.user!.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    // If this is set as default, unset other defaults
    if (data.isDefault) {
      await prisma.warehouse.updateMany({
        where: {
          merchantId: req.user!.merchantId,
          isDefault: true,
        },
        data: { isDefault: false },
      });
    }

    // Create warehouse in Swiftora
    const warehouse = await prisma.warehouse.create({
      data: {
        name: data.name,
        contactPerson: data.contactPerson,
        phone: data.phone,
        email: data.email,
        address: data.address,
        city: data.city,
        state: data.state,
        pincode: data.pincode,
        isDefault: data.isDefault,
        merchantId: req.user!.merchantId,
      },
    });

    // Sync to Delhivery if enabled
    let delhiverySync = { success: false, message: '' };
    if (data.syncToDelhivery) {
      try {
        const delhiveryData = {
          name: data.name,
          phone: data.phone,
          address: data.address,
          city: data.city,
          state: data.state,
          pin: data.pincode,
          country: 'India',
          return_name: data.name,
          return_address: data.address,
          return_city: data.city,
          return_state: data.state,
          return_pin: data.pincode,
        };

        await delhivery.createWarehouse(delhiveryData, req.user!.merchantId!);
        delhiverySync = { success: true, message: 'Synced to Delhivery' };
        console.log('Warehouse synced to Delhivery:', data.name);
      } catch (err: any) {
        console.error('Delhivery warehouse sync error:', err.response?.data || err.message);
        delhiverySync = {
          success: false,
          message: err.response?.data?.message || err.message || 'Failed to sync to Delhivery'
        };
      }
    }

    res.status(201).json({
      ...warehouse,
      delhiverySync
    });
  } catch (error) {
    next(error);
  }
});

// Update warehouse
router.put('/:id', async (req: AuthRequest, res, next) => {
  try {
    const data = CreateWarehouseSchema.partial().parse(req.body);

    const warehouse = await prisma.warehouse.findFirst({
      where: {
        id: req.params.id,
        merchantId: req.user!.merchantId!,
      },
    });

    if (!warehouse) {
      throw new AppError(404, 'Warehouse not found');
    }

    // If setting as default, unset other defaults
    if (data.isDefault) {
      await prisma.warehouse.updateMany({
        where: {
          merchantId: req.user!.merchantId!,
          isDefault: true,
          id: { not: warehouse.id },
        },
        data: { isDefault: false },
      });
    }

    const updated = await prisma.warehouse.update({
      where: { id: warehouse.id },
      data,
    });

    res.json(updated);
  } catch (error) {
    next(error);
  }
});

// Delete warehouse
router.delete('/:id', async (req: AuthRequest, res, next) => {
  try {
    const warehouse = await prisma.warehouse.findFirst({
      where: {
        id: req.params.id,
        merchantId: req.user!.merchantId!,
      },
    });

    if (!warehouse) {
      throw new AppError(404, 'Warehouse not found');
    }

    // Soft delete
    await prisma.warehouse.update({
      where: { id: warehouse.id },
      data: { isActive: false },
    });

    res.json({ message: 'Warehouse deleted successfully' });
  } catch (error) {
    next(error);
  }
});

// Setup JS Enterprises warehouse (quick fix for user)
router.post('/setup-js-enterprises', async (req: AuthRequest, res, next) => {
  try {
    if (!req.user?.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    // JS Enterprises warehouse details from Delhivery
    const jsEnterprisesData = {
      name: 'JS Enterprises',
      contactPerson: 'Samsudinbasha Jagirusen',
      phone: '9344268276',
      email: 'bashasam25@gmail.com',
      address: '1610 Ground Ground Bengaluru 41st Cross 18th main road 4th T block',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560068',
      isDefault: true,
      isActive: true,
    };

    // Check if JS Enterprises warehouse already exists
    let warehouse = await prisma.warehouse.findFirst({
      where: {
        merchantId: req.user.merchantId,
        name: 'JS Enterprises',
      },
    });

    if (warehouse) {
      // Update existing
      warehouse = await prisma.warehouse.update({
        where: { id: warehouse.id },
        data: jsEnterprisesData,
      });
    } else {
      // Unset other defaults
      await prisma.warehouse.updateMany({
        where: {
          merchantId: req.user.merchantId,
          isDefault: true,
        },
        data: { isDefault: false },
      });

      // Create new
      warehouse = await prisma.warehouse.create({
        data: {
          ...jsEnterprisesData,
          merchantId: req.user.merchantId,
        },
      });
    }

    // Also register with Delhivery
    let delhiveryResult = { success: false, message: '' };
    try {
      const delhiveryData = {
        name: jsEnterprisesData.name,
        phone: jsEnterprisesData.phone,
        address: jsEnterprisesData.address,
        city: jsEnterprisesData.city,
        state: jsEnterprisesData.state,
        pin: jsEnterprisesData.pincode,
        country: 'India',
        return_name: jsEnterprisesData.name,
        return_address: jsEnterprisesData.address,
        return_city: jsEnterprisesData.city,
        return_state: jsEnterprisesData.state,
        return_pin: jsEnterprisesData.pincode,
      };

      const delhiveryResponse = await delhivery.createWarehouse(delhiveryData, req.user.merchantId);
      console.log('Delhivery warehouse response:', JSON.stringify(delhiveryResponse, null, 2));
      delhiveryResult = { success: true, message: 'Registered with Delhivery' };
    } catch (err: any) {
      console.error('Delhivery warehouse registration error:', err.response?.data || err.message);
      delhiveryResult = {
        success: false,
        message: err.response?.data?.message || err.message || 'Failed to register with Delhivery'
      };
    }

    res.json({
      success: true,
      message: 'JS Enterprises warehouse set up successfully',
      warehouse,
      delhiveryResult,
    });
  } catch (error) {
    next(error);
  }
});

// Sync warehouse to Delhivery
router.post('/:id/sync-to-delhivery', async (req: AuthRequest, res, next) => {
  try {
    if (!req.user?.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    const warehouse = await prisma.warehouse.findFirst({
      where: {
        id: req.params.id,
        merchantId: req.user.merchantId,
      },
    });

    if (!warehouse) {
      throw new AppError(404, 'Warehouse not found');
    }

    const delhiveryData = {
      name: warehouse.name,
      phone: warehouse.phone,
      address: warehouse.address,
      city: warehouse.city,
      state: warehouse.state,
      pin: warehouse.pincode,
      country: 'India',
      return_name: warehouse.name,
      return_address: warehouse.address,
      return_city: warehouse.city,
      return_state: warehouse.state,
      return_pin: warehouse.pincode,
    };

    const delhiveryResponse = await delhivery.createWarehouse(delhiveryData, req.user.merchantId);
    console.log('Delhivery warehouse response:', JSON.stringify(delhiveryResponse, null, 2));

    res.json({
      success: true,
      message: 'Warehouse registered with Delhivery',
      delhiveryResponse,
    });
  } catch (error: any) {
    console.error('Delhivery sync error:', error.response?.data || error.message);
    res.status(400).json({
      success: false,
      error: error.response?.data?.message || error.message || 'Failed to sync to Delhivery',
    });
  }
});

// Fix all orders to use JS Enterprises warehouse
router.post('/fix-orders-warehouse', async (req: AuthRequest, res, next) => {
  try {
    if (!req.user?.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    // Find the JS Enterprises warehouse
    let jsWarehouse = await prisma.warehouse.findFirst({
      where: {
        merchantId: req.user.merchantId,
        name: 'JS Enterprises',
      },
    });

    // If not found, create it
    if (!jsWarehouse) {
      jsWarehouse = await prisma.warehouse.create({
        data: {
          name: 'JS Enterprises',
          contactPerson: 'Samsudinbasha Jagirusen',
          phone: '9344268276',
          email: 'bashasam25@gmail.com',
          address: '1610 Ground Ground Bengaluru 41st Cross 18th main road 4th T block',
          city: 'Bengaluru',
          state: 'Karnataka',
          pincode: '560068',
          isDefault: true,
          isActive: true,
          merchantId: req.user.merchantId,
        },
      });
    }

    // Set JS Enterprises as the only default
    await prisma.warehouse.updateMany({
      where: {
        merchantId: req.user.merchantId,
        id: { not: jsWarehouse.id },
      },
      data: { isDefault: false },
    });

    await prisma.warehouse.update({
      where: { id: jsWarehouse.id },
      data: { isDefault: true },
    });

    // Update all orders to use this warehouse
    const updateResult = await prisma.order.updateMany({
      where: {
        merchantId: req.user.merchantId,
        awbNumber: null, // Only update orders without AWB (not yet shipped)
      },
      data: {
        warehouseId: jsWarehouse.id,
      },
    });

    res.json({
      success: true,
      message: `Fixed ${updateResult.count} orders to use JS Enterprises warehouse`,
      warehouse: jsWarehouse,
      ordersUpdated: updateResult.count,
    });
  } catch (error) {
    next(error);
  }
});

// Cleanup placeholder/duplicate warehouses
router.post('/cleanup-duplicates', async (req: AuthRequest, res, next) => {
  try {
    if (!req.user?.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    // Delete placeholder warehouses (soft delete)
    const placeholderNames = ['Main Warehouse', 'Secondary Warehouse', 'Default Warehouse'];

    const result = await prisma.warehouse.updateMany({
      where: {
        merchantId: req.user.merchantId,
        name: { in: placeholderNames },
      },
      data: { isActive: false },
    });

    res.json({
      success: true,
      message: `Removed ${result.count} placeholder warehouses`,
      removed: result.count,
    });
  } catch (error) {
    next(error);
  }
});

export const warehousesRouter = router;
