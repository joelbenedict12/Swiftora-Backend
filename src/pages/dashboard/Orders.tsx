import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertCircle,
  CheckCircle2,
  MapPin,
  Package,
  RefreshCw,
  Search,
  Truck,
  Plus,
  MoreHorizontal,
  Send,
  FileText,
  XCircle,
  Building,
} from "lucide-react";
import { ordersApi, warehousesApi } from "@/lib/api";

type Order = {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone?: string;
  shippingCity?: string;
  shippingState?: string;
  shippingPincode?: string;
  awbNumber?: string | null;
  status: string;
  createdAt: string;
  paymentMode?: string;
  codAmount?: number | null;
  warehouse?: {
    id: string;
    name: string;
  } | null;
};

type Warehouse = {
  id: string;
  name: string;
  city: string;
  phone: string;
};

const statusBadgeVariant = (status: string) => {
  const normalized = status?.toUpperCase();
  if (["DELIVERED"].includes(normalized)) return "secondary" as const;
  if (["IN_TRANSIT", "READY_TO_SHIP", "OUT_FOR_DELIVERY"].includes(normalized))
    return "outline" as const;
  if (["PENDING", "PROCESSING", "MANIFESTED"].includes(normalized))
    return "default" as const;
  if (["RTO", "RTO_DELIVERED", "FAILED", "CANCELLED"].includes(normalized))
    return "destructive" as const;
  return "outline" as const;
};

const formatStatus = (status: string) => {
  return status
    ? status
      .toLowerCase()
      .split("_")
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join(" ")
    : "-";
};

const Orders = () => {
  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [shippingOrderId, setShippingOrderId] = useState<string | null>(null);

  // Assign pickup location state
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [showPickupModal, setShowPickupModal] = useState(false);
  const [selectedOrderForPickup, setSelectedOrderForPickup] = useState<Order | null>(null);
  const [isAssigning, setIsAssigning] = useState(false);

  const loadOrders = async () => {
    try {
      setIsLoading(true);

      const response = await ordersApi.list({
        status: statusFilter !== 'all' ? statusFilter : '',
        page: 1,
        limit: 100,
      });
      setOrders(response.data.orders || []);
    } catch (error: any) {
      const message = error?.response?.data?.error || error?.message || "Failed to load orders";
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const loadWarehouses = async () => {
    try {
      const response = await warehousesApi.list();
      setWarehouses(response.data || []);
    } catch (error) {
      console.error("Failed to load warehouses:", error);
    }
  };

  const openPickupModal = (order: Order) => {
    setSelectedOrderForPickup(order);
    setShowPickupModal(true);
    if (warehouses.length === 0) {
      loadWarehouses();
    }
  };

  const handleAssignPickup = async (warehouseId: string) => {
    if (!selectedOrderForPickup) return;

    try {
      setIsAssigning(true);
      const response = await ordersApi.assignPickupLocation(selectedOrderForPickup.id, warehouseId);

      if (response.data.success) {
        toast.success(response.data.message || "Pickup location assigned!");
        setShowPickupModal(false);
        setSelectedOrderForPickup(null);
        loadOrders();
      } else {
        toast.error(response.data.error || "Failed to assign pickup location");
      }
    } catch (error: any) {
      const message = error?.response?.data?.error || error?.message || "Failed to assign";
      toast.error(message);
    } finally {
      setIsAssigning(false);
    }
  };

  const handleShipToDelhivery = async (orderId: string) => {
    try {
      setShippingOrderId(orderId);
      const response = await ordersApi.shipToDelhivery(orderId);

      if (response.data.success) {
        toast.success(`Shipped! AWB: ${response.data.awbNumber}`);
        // Reload orders to show updated AWB
        loadOrders();
      } else {
        toast.error(response.data.error || "Failed to ship order");
      }
    } catch (error: any) {
      const message = error?.response?.data?.error || error?.message || "Failed to ship order";
      toast.error(message);
    } finally {
      setShippingOrderId(null);
    }
  };

  useEffect(() => {
    loadOrders();
    loadWarehouses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  const filtered = useMemo(() => {
    if (!search) return orders;
    const q = search.toLowerCase();
    return orders.filter((o) =>
      [o.orderNumber, o.customerName, o.awbNumber, o.customerPhone]
        .filter(Boolean)
        .some((field) => field!.toString().toLowerCase().includes(q))
    );
  }, [orders, search]);

  const stats = {
    total: orders.length,
    inTransit: orders.filter((o) => o.status?.toUpperCase() === "IN_TRANSIT").length,
    delivered: orders.filter((o) => o.status?.toUpperCase() === "DELIVERED").length,
    pendingCod: orders.filter((o) => (o.codAmount || 0) > 0).length,
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Orders</h1>
          <p className="text-muted-foreground">
            Manage your orders and create shipments with Delhivery.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" className="gap-2" onClick={loadOrders} disabled={isLoading}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </Button>
          <Button className="gap-2" onClick={() => navigate("/dashboard/orders/new")}>
            <Plus className="w-4 h-4" />
            Create Order
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Orders</CardTitle>
            <Package className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.total}</div>
            <p className="text-xs text-muted-foreground">All time</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">In Transit</CardTitle>
            <Truck className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.inTransit}</div>
            <p className="text-xs text-muted-foreground">Moving right now</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Delivered</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.delivered}</div>
            <p className="text-xs text-muted-foreground">Completed shipments</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">COD Pending</CardTitle>
            <AlertCircle className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.pendingCod}</div>
            <p className="text-xs text-muted-foreground">Awaiting remittance</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="px-6 py-4 border-b">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <CardTitle>All Orders</CardTitle>
              <CardDescription>Fetched from backend in real-time</CardDescription>
            </div>
            <div className="flex flex-col gap-3 md:flex-row md:items-center">
              <div className="relative w-full md:w-64">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search order, customer, AWB"
                  className="pl-9"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-[180px]">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="processing">Processing</SelectItem>
                  <SelectItem value="ready_to_ship">Ready to Ship</SelectItem>
                  <SelectItem value="in_transit">In Transit</SelectItem>
                  <SelectItem value="out_for_delivery">Out for Delivery</SelectItem>
                  <SelectItem value="delivered">Delivered</SelectItem>
                  <SelectItem value="rto">RTO</SelectItem>
                  <SelectItem value="failed">Failed</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="outline" onClick={loadOrders} disabled={isLoading} className="gap-2">
                <RefreshCw className="h-4 w-4" />
                Reload
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[140px]">Order #</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Destination</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>AWB</TableHead>
                <TableHead>COD</TableHead>
                <TableHead className="text-right">Created</TableHead>
                <TableHead className="w-[100px]">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    Loading orders...
                  </TableCell>
                </TableRow>
              )}
              {!isLoading && filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    No orders found. Create your first order.
                  </TableCell>
                </TableRow>
              )}
              {!isLoading &&
                filtered.map((order) => (
                  <TableRow key={order.id} className="hover:bg-muted/50">
                    <TableCell className="font-medium">{order.orderNumber || order.id}</TableCell>
                    <TableCell>
                      <div className="font-medium">{order.customerName || "-"}</div>
                      <div className="text-sm text-muted-foreground">{order.customerPhone || "-"}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-muted-foreground" />
                        <span>
                          {[order.shippingCity, order.shippingState, order.shippingPincode]
                            .filter(Boolean)
                            .join(", ") || "-"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusBadgeVariant(order.status)} className="capitalize">
                        {formatStatus(order.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>{order.awbNumber || "-"}</TableCell>
                    <TableCell>
                      {order.paymentMode === "COD"
                        ? `₹${Number(order.codAmount || 0).toFixed(2)}`
                        : "-"}
                    </TableCell>
                    <TableCell className="text-right text-sm text-muted-foreground">
                      {order.createdAt
                        ? new Date(order.createdAt).toLocaleString()
                        : "-"}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {!order.awbNumber && (
                            <DropdownMenuItem
                              onClick={() => openPickupModal(order)}
                              className="gap-2"
                            >
                              <Building className="h-4 w-4" />
                              Assign Pickup Location
                            </DropdownMenuItem>
                          )}
                          {!order.awbNumber && (
                            <DropdownMenuItem
                              onClick={() => handleShipToDelhivery(order.id)}
                              disabled={shippingOrderId === order.id}
                              className="gap-2 text-blue-600"
                            >
                              <Send className="h-4 w-4" />
                              {shippingOrderId === order.id ? "Shipping..." : "Ship to Delhivery"}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem className="gap-2">
                            <FileText className="h-4 w-4" />
                            View Details
                          </DropdownMenuItem>
                          {order.awbNumber && (
                            <DropdownMenuItem className="gap-2">
                              <Truck className="h-4 w-4" />
                              Track Shipment
                            </DropdownMenuItem>
                          )}
                          {!order.awbNumber && order.status === "PENDING" && (
                            <DropdownMenuItem className="gap-2 text-red-600">
                              <XCircle className="h-4 w-4" />
                              Cancel Order
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Assign Pickup Location Modal */}
      <Dialog open={showPickupModal} onOpenChange={setShowPickupModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Assign Pickup Location</DialogTitle>
            <DialogDescription>
              Select where this order will be picked up from
            </DialogDescription>
          </DialogHeader>

          <div className="py-4">
            {selectedOrderForPickup && (
              <p className="text-sm text-muted-foreground mb-4">
                Order: <span className="font-medium">{selectedOrderForPickup.orderNumber}</span>
              </p>
            )}

            {warehouses.length === 0 ? (
              <div className="text-center py-6">
                <Building className="h-12 w-12 mx-auto text-muted-foreground mb-3" />
                <p className="text-muted-foreground mb-4">No pickup locations found</p>
                <Button onClick={() => navigate("/dashboard/settings")}>
                  Create Pickup Location
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                {warehouses.map((wh) => (
                  <button
                    key={wh.id}
                    onClick={() => handleAssignPickup(wh.id)}
                    disabled={isAssigning}
                    className="w-full p-4 text-left rounded-lg border hover:bg-muted/50 transition-colors flex items-center justify-between group"
                  >
                    <div>
                      <p className="font-medium">{wh.name}</p>
                      <p className="text-sm text-muted-foreground">{wh.city} • {wh.phone}</p>
                    </div>
                    <CheckCircle2 className="h-5 w-5 text-green-600 opacity-0 group-hover:opacity-100 transition-opacity" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default Orders;

