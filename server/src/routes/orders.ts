import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { authenticate, AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/error.js';
import { delhivery } from '../services/delhivery.js';

const router = Router();

router.use(authenticate);

const CreateOrderSchema = z.object({
  // Customer
  customerName: z.string(),
  customerPhone: z.string(),
  customerEmail: z.string().email().optional(),

  // Shipping
  shippingAddress: z.string(),
  shippingCity: z.string(),
  shippingState: z.string(),
  shippingPincode: z.string(),
  shippingLandmark: z.string().optional(),

  // Product
  productName: z.string(),
  productValue: z.number(),
  quantity: z.number().default(1),

  // Payment
  paymentMode: z.enum(['PREPAID', 'COD']),
  codAmount: z.number().optional(),

  // Dimensions
  weight: z.number(),
  length: z.number().optional(),
  breadth: z.number().optional(),
  height: z.number().optional(),

  // B2B
  isB2B: z.boolean().default(false),
  gstNumber: z.string().optional(),
  invoiceNumber: z.string().optional(),
  deliveryType: z.string().optional(),
  slotDate: z.string().optional(),
  slotTime: z.string().optional(),

  // Metadata
  warehouseId: z.string(),
  channel: z.string().optional(),
  notes: z.string().optional(),
});

// List orders
router.get('/', async (req: AuthRequest, res, next) => {
  try {
    const { status, search, page = '1', limit = '50' } = req.query;

    // Handle users without merchantId
    if (!req.user?.merchantId) {
      return res.json({
        orders: [],
        pagination: {
          total: 0,
          page: 1,
          limit: parseInt(limit as string),
          totalPages: 0,
        },
      });
    }

    const where: any = {
      merchantId: req.user.merchantId,
    };

    if (status && status !== 'ALL') {
      where.status = status;
    }

    if (search) {
      where.OR = [
        { orderNumber: { contains: search as string, mode: 'insensitive' } },
        { awbNumber: { contains: search as string, mode: 'insensitive' } },
        { customerName: { contains: search as string, mode: 'insensitive' } },
        { customerPhone: { contains: search as string } },
      ];
    }

    const skip = (parseInt(page as string) - 1) * parseInt(limit as string);
    const take = parseInt(limit as string);

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: {
          warehouse: {
            select: { name: true, pincode: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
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

// Get single order
router.get('/:id', async (req: AuthRequest, res, next) => {
  try {
    const order = await prisma.order.findFirst({
      where: {
        id: req.params.id,
        merchantId: req.user!.merchantId,
      },
      include: {
        warehouse: true,
        packages: true,
        trackingEvents: {
          orderBy: { timestamp: 'desc' },
        },
      },
    });

    if (!order) {
      throw new AppError(404, 'Order not found');
    }

    res.json(order);
  } catch (error) {
    next(error);
  }
});

// Create order
router.post('/', async (req: AuthRequest, res, next) => {
  try {
    console.log('=== CREATE ORDER REQUEST ===');
    console.log('Body:', JSON.stringify(req.body, null, 2));

    // Validate input
    const data = CreateOrderSchema.parse(req.body);
    console.log('Validated data:', data);

    if (!req.user!.merchantId) {
      return res.status(400).json({ error: 'Merchant account required' });
    }

    // Generate order number
    const count = await prisma.order.count({
      where: { merchantId: req.user!.merchantId },
    });
    const orderNumber = `ORD${Date.now()}${count + 1}`;
    console.log('Generated order number:', orderNumber);

    // Calculate volumetric and chargeable weight
    let volumetricWeight = 0;
    if (data.length && data.breadth && data.height) {
      volumetricWeight = (data.length * data.breadth * data.height) / 5000;
    }
    const chargeableWeight = Math.max(data.weight, volumetricWeight);

    // Get or create warehouse
    let warehouse = await prisma.warehouse.findFirst({
      where: {
        id: data.warehouseId,
        merchantId: req.user!.merchantId,
      },
    });

    if (!warehouse) {
      console.log('Warehouse not found, creating default');
      warehouse = await prisma.warehouse.create({
        data: {
          merchantId: req.user!.merchantId,
          name: 'Default Warehouse',
          address: '123 Default Address',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400001',
          phone: '+91-9876543210',
          email: 'warehouse@swiftora.com',
          isDefault: true,
        },
      });
    }
    console.log('Using warehouse:', warehouse.id);

    // Create order in DB
    const order = await prisma.order.create({
      data: {
        orderNumber,
        merchantId: req.user!.merchantId,
        userId: req.user!.id,
        warehouseId: warehouse.id,

        customerName: data.customerName,
        customerPhone: data.customerPhone,
        customerEmail: data.customerEmail,

        shippingAddress: data.shippingAddress,
        shippingCity: data.shippingCity,
        shippingState: data.shippingState,
        shippingPincode: data.shippingPincode,
        shippingLandmark: data.shippingLandmark,

        productName: data.productName,
        productValue: data.productValue,
        quantity: data.quantity,

        paymentMode: data.paymentMode,
        codAmount: data.codAmount || 0,

        weight: data.weight,
        length: data.length,
        breadth: data.breadth,
        height: data.height,
        volumetricWeight,
        chargeableWeight,

        isB2B: data.isB2B,
        gstNumber: data.gstNumber,
        invoiceNumber: data.invoiceNumber,
        deliveryType: data.deliveryType,

        channel: data.channel,
        notes: data.notes,

        status: 'PENDING',
      },
    });
    console.log('Order created:', order.id);

    // Try to create shipment in Delhivery (synchronous but non-blocking on errors)
    let awbNumber: string | null = null;
    try {
      console.log('Creating Delhivery shipment for order:', orderNumber);
      const shipmentData = {
        pickup_location: warehouse.delhiveryName || warehouse.name, // Use exact Delhivery-synced name
        shipments: [{
          name: data.customerName,
          add: data.shippingAddress,
          pin: data.shippingPincode,
          city: data.shippingCity,
          state: data.shippingState,
          country: 'India',
          phone: data.customerPhone,
          order: orderNumber,
          payment_mode: data.paymentMode === 'COD' ? ('COD' as const) : ('Prepaid' as const),
          return_pin: warehouse.pincode,
          return_city: warehouse.city,
          return_phone: warehouse.phone,
          return_add: warehouse.address,
          return_state: warehouse.state,
          return_country: 'India',
          products_desc: data.productName,
          cod_amount: data.codAmount || 0,
          total_amount: data.productValue,
          seller_name: warehouse.name,
          quantity: data.quantity,
          weight: chargeableWeight,
          shipment_width: data.breadth,
          shipment_height: data.height,
          shipping_mode: ('Surface' as const),
          address_type: ('home' as const),
        }],
      };

      const shipmentResponse = await delhivery.createShipment(shipmentData);
      console.log('Delhivery response:', JSON.stringify(shipmentResponse, null, 2));

      if (shipmentResponse?.packages?.[0]) {
        const pkg = shipmentResponse.packages[0];
        awbNumber = pkg.waybill;
        await prisma.order.update({
          where: { id: order.id },
          data: {
            awbNumber: pkg.waybill,
            courierName: pkg.courier_name || 'Delhivery',
            status: 'READY_TO_SHIP',
          },
        });
        console.log('Order updated with AWB:', pkg.waybill);
      } else {
        console.log('No AWB in Delhivery response, response:', JSON.stringify(shipmentResponse, null, 2));
      }
    } catch (err: any) {
      const delhiveryErr = err.response?.data || err.message;
      console.error('Delhivery shipment creation error:', delhiveryErr);
      // Save error for debugging - include in response
      await prisma.order.update({
        where: { id: order.id },
        data: {
          notes: `Delhivery Error: ${JSON.stringify(delhiveryErr)}`,
        },
      });
    }

    // Return order with AWB if available
    return res.status(201).json({
      order: {
        ...order,
        awbNumber: awbNumber || order.awbNumber,
      }
    });
  } catch (error: any) {
    console.error('=== CREATE ORDER ERROR ===', error);

    // Handle Zod validation errors
    if (error.name === 'ZodError') {
      return res.status(400).json({
        error: 'Validation failed',
        details: error.errors,
      });
    }

    // Handle other errors
    return res.status(500).json({
      error: error.message || 'Failed to create order',
      ...(process.env.NODE_ENV === 'development' && { stack: error.stack }),
    });
  }
});

// Cancel order
router.post('/:id/cancel', async (req: AuthRequest, res, next) => {
  try {
    const order = await prisma.order.findFirst({
      where: {
        id: req.params.id,
        merchantId: req.user!.merchantId,
      },
    });

    if (!order) {
      throw new AppError(404, 'Order not found');
    }

    if (!['PENDING', 'READY_TO_SHIP'].includes(order.status)) {
      throw new AppError(400, 'Cannot cancel order in current status');
    }

    const updated = await prisma.order.update({
      where: { id: order.id },
      data: { status: 'CANCELLED' },
    });

    res.json(updated);
  } catch (error) {
    next(error);
  }
});

// Bulk import orders
router.post('/bulk/import', async (req: AuthRequest, res, next) => {
  try {
    const { orders } = req.body;

    if (!Array.isArray(orders) || orders.length === 0) {
      throw new AppError(400, 'Invalid orders data');
    }

    // TODO: Implement bulk import with job queue
    // For now, return placeholder
    res.json({
      message: 'Bulk import started',
      jobId: `job_${Date.now()}`,
      total: orders.length,
    });
  } catch (error) {
    next(error);
  }
});

// Note: Delhivery does NOT provide order syncing
// Orders are created locally, then shipments are created in Delhivery

// Ship order to Delhivery - creates shipment and gets AWB
router.post('/:id/ship', async (req: AuthRequest, res, next) => {
  try {
    if (!req.user?.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    const order = await prisma.order.findFirst({
      where: {
        id: req.params.id,
        merchantId: req.user.merchantId,
      },
      include: {
        warehouse: true,
      },
    });

    if (!order) {
      throw new AppError(404, 'Order not found');
    }

    if (order.awbNumber) {
      throw new AppError(400, 'This order has already been shipped. AWB: ' + order.awbNumber);
    }

    if (!order.warehouse) {
      throw new AppError(400, 'No pickup location assigned to this order. Please create a pickup location in Settings first.');
    }

    const warehouse = order.warehouse;

    // Validate warehouse has complete data (customer-friendly errors)
    const missingFields: string[] = [];
    if (!warehouse.phone) missingFields.push('Phone Number');
    if (!warehouse.address) missingFields.push('Address');
    if (!warehouse.city) missingFields.push('City');
    if (!warehouse.state) missingFields.push('State');
    if (!warehouse.pincode) missingFields.push('Pincode');

    if (missingFields.length > 0) {
      throw new AppError(400,
        `Your pickup location "${warehouse.name}" is missing required information: ${missingFields.join(', ')}. ` +
        'Please update your pickup location in Settings → Pickup Locations.'
      );
    }

    // Step 1: Register the warehouse with Delhivery (if not already synced)
    let warehouseRegistered = false;
    let warehouseError = '';
    let pickupLocationName = warehouse.delhiveryName || warehouse.name; // Use exact Delhivery name

    // If already synced, skip registration
    if (warehouse.delhiverySynced && warehouse.delhiveryName) {
      console.log('Warehouse already synced to Delhivery:', warehouse.delhiveryName);
      warehouseRegistered = true;
      pickupLocationName = warehouse.delhiveryName;
    } else {
      console.log('Registering warehouse with Delhivery:', warehouse.name);
      try {
        const warehouseData = {
          name: warehouse.name,
          phone: warehouse.phone,
          address: warehouse.address,
          city: warehouse.city,
          state: warehouse.state,
          pin: warehouse.pincode,
          country: 'India',
          email: warehouse.email || undefined,
          registered_name: warehouse.name,
          return_name: warehouse.name,
          return_address: warehouse.address,
          return_city: warehouse.city,
          return_state: warehouse.state,
          return_pin: warehouse.pincode,
          return_country: 'India',
        };
        const warehouseResult = await delhivery.createWarehouse(warehouseData, req.user.merchantId);
        console.log('Delhivery warehouse registration result:', JSON.stringify(warehouseResult, null, 2));

        // Check if the result indicates success
        if (warehouseResult && !warehouseResult.error) {
          warehouseRegistered = true;
          pickupLocationName = warehouse.name;

          // Update warehouse sync status in database
          await prisma.warehouse.update({
            where: { id: warehouse.id },
            data: {
              delhiverySynced: true,
              delhiveryName: warehouse.name,
            },
          });
        } else {
          warehouseError = warehouseResult?.error || warehouseResult?.message || 'Unknown warehouse error';
        }
      } catch (warehouseErr: any) {
        const errDetails = warehouseErr.response?.data || warehouseErr.message || 'Unknown error';
        console.error('Delhivery warehouse registration failed:', errDetails);
        warehouseError = typeof errDetails === 'object' ? JSON.stringify(errDetails) : String(errDetails);

        // Check if it's a "duplicate" or "already exists" - that's OK
        if (warehouseError.toLowerCase().includes('already exists') ||
          warehouseError.toLowerCase().includes('duplicate') ||
          warehouseError.toLowerCase().includes('already registered')) {
          warehouseRegistered = true;
          warehouseError = '';
          pickupLocationName = warehouse.name;

          // Mark as synced since it exists in Delhivery
          await prisma.warehouse.update({
            where: { id: warehouse.id },
            data: {
              delhiverySynced: true,
              delhiveryName: warehouse.name,
            },
          });
        }
      }
    }

    // If warehouse registration failed, return a SIMPLE error
    if (!warehouseRegistered && warehouseError) {
      console.error('Warehouse registration error details:', warehouseError);
      return res.status(400).json({
        success: false,
        error: `Pickup location not registered in Delhivery. Please check your Delhivery account or contact support.`,
        details: 'Pickup location needs to be registered in Delhivery first',
      });
    }

    // Create shipment in Delhivery
    const shipmentData = {
      pickup_location: pickupLocationName, // Use exact Delhivery name determined above
      shipments: [{
        name: order.customerName,
        add: order.shippingAddress,
        pin: order.shippingPincode,
        city: order.shippingCity,
        state: order.shippingState,
        country: 'India',
        phone: order.customerPhone,
        order: order.orderNumber,
        payment_mode: order.paymentMode === 'COD' ? ('COD' as const) : ('Prepaid' as const),
        return_pin: warehouse.pincode,
        return_city: warehouse.city,
        return_phone: warehouse.phone,
        return_add: warehouse.address,
        return_state: warehouse.state,
        return_country: 'India',
        products_desc: order.productName,
        cod_amount: Number(order.codAmount) || 0,
        total_amount: Number(order.productValue),
        seller_name: warehouse.name,
        quantity: order.quantity,
        weight: Number(order.chargeableWeight) || Number(order.weight) || 0.5,
        shipment_width: Number(order.breadth) || 10,
        shipment_height: Number(order.height) || 10,
        shipping_mode: ('Surface' as const),
        address_type: ('home' as const),
      }],
    };

    console.log('Shipping order to Delhivery:', order.orderNumber);
    console.log('Shipment data:', JSON.stringify(shipmentData, null, 2));

    const shipmentResponse = await delhivery.createShipment(shipmentData);
    console.log('Delhivery response:', JSON.stringify(shipmentResponse, null, 2));

    // Check for success
    if (shipmentResponse?.packages?.[0]?.waybill) {
      const pkg = shipmentResponse.packages[0];
      const awbNumber = pkg.waybill;

      // Update order with AWB
      const updated = await prisma.order.update({
        where: { id: order.id },
        data: {
          awbNumber,
          courierName: pkg.courier_name || 'Delhivery',
          status: 'READY_TO_SHIP',
        },
      });

      return res.json({
        success: true,
        awbNumber,
        courierName: pkg.courier_name || 'Delhivery',
        order: updated,
      });
    } else {
      // Handle Delhivery error response - Log FULL response for debugging
      console.error('FULL Delhivery Response:', JSON.stringify(shipmentResponse, null, 2));

      const rawError = shipmentResponse?.rmk ||
        shipmentResponse?.packages?.[0]?.remarks ||
        shipmentResponse?.packages?.[0]?.status ||
        shipmentResponse?.message ||
        shipmentResponse?.error ||
        'Unknown error';

      console.error('Delhivery shipment failed. Raw error:', rawError);

      // Show the actual Delhivery error to the user for debugging
      // Only translate very specific, well-known errors
      let userError = '';
      const errorLower = String(rawError).toLowerCase();

      // Very specific error patterns that we can confidently translate
      if (errorLower.includes('not serviceable') || errorLower.includes('serviceability')) {
        userError = 'Delivery to this pincode is not serviceable by Delhivery.';
      } else if (errorLower.includes('pickup location') && errorLower.includes('not found')) {
        userError = 'Pickup location not found in Delhivery. Please sync your pickup location.';
      } else if (errorLower.includes('cod remittance') || errorLower.includes('cod due') ||
        (errorLower.includes('cod') && errorLower.includes('block'))) {
        userError = 'COD payments pending. Please clear dues with Delhivery.';
      } else if (errorLower.includes('insufficient') && errorLower.includes('balance')) {
        userError = 'Insufficient wallet balance in Delhivery. Please recharge.';
      } else if (errorLower.includes('duplicate order') || errorLower.includes('already exists')) {
        userError = 'This order has already been shipped.';
      } else {
        // Show the actual error from Delhivery - don't mask it
        userError = `Delhivery Error: ${rawError}`;
      }

      throw new AppError(400, userError);
    }
  } catch (error: any) {
    console.error('Ship to Delhivery error:', error.response?.data || error.message);

    if (error instanceof AppError) {
      next(error);
    } else {
      const msg = error.response?.data?.message || error.message || 'Failed to create shipment';
      next(new AppError(400, msg));
    }
  }
});

// Assign pickup location to an order
router.put('/:id/pickup-location', async (req: AuthRequest, res, next) => {
  try {
    if (!req.user?.merchantId) {
      throw new AppError(400, 'Merchant account required');
    }

    const { warehouseId } = req.body;
    if (!warehouseId) {
      throw new AppError(400, 'Pickup location ID is required');
    }

    const order = await prisma.order.findFirst({
      where: {
        id: req.params.id,
        merchantId: req.user.merchantId,
      },
    });

    if (!order) {
      throw new AppError(404, 'Order not found');
    }

    if (order.awbNumber) {
      throw new AppError(400, 'Cannot change pickup location for shipped orders');
    }

    // Verify warehouse belongs to merchant
    const warehouse = await prisma.warehouse.findFirst({
      where: {
        id: warehouseId,
        merchantId: req.user.merchantId,
        isActive: true,
      },
    });

    if (!warehouse) {
      throw new AppError(404, 'Pickup location not found');
    }

    const updated = await prisma.order.update({
      where: { id: order.id },
      data: { warehouseId: warehouse.id },
      include: { warehouse: true },
    });

    res.json({
      success: true,
      message: `Pickup location set to "${warehouse.name}"`,
      order: updated,
    });
  } catch (error) {
    next(error);
  }
});

export const ordersRouter = router;
