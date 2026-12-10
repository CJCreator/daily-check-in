import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ASSET_CATEGORIES, ASSET_CATEGORY_LABELS } from "@/lib/assets";
import type { AssetRow } from "@/lib/assets.functions";
import type { Employee } from "@/lib/data";

import type { useAssetActions } from "./useAssets";

type Actions = ReturnType<typeof useAssetActions>;

export function AddAssetDialog({
  open,
  onOpenChange,
  actions,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  actions: Actions;
}) {
  const [tag, setTag] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("laptop");
  const [serial, setSerial] = useState("");
  const [purchased, setPurchased] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add asset</DialogTitle>
          <DialogDescription>
            Record a company asset so it can be assigned and cleared at exit.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="asset-tag">Asset tag</Label>
            <Input
              id="asset-tag"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="asset-name">Name</Label>
            <Input
              id="asset-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="asset-category">Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger id="asset-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ASSET_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {ASSET_CATEGORY_LABELS[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="asset-serial">Serial number</Label>
            <Input
              id="asset-serial"
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="asset-purchased">Purchase date</Label>
            <Input
              id="asset-purchased"
              type="date"
              value={purchased}
              onChange={(e) => setPurchased(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={actions.create.isPending || !tag.trim() || !name.trim()}
            onClick={() =>
              actions.create.mutate(
                {
                  data: {
                    tag,
                    name,
                    category,
                    serial_number: serial,
                    purchase_date: purchased || null,
                  },
                },
                {
                  onSuccess: () => {
                    setTag("");
                    setName("");
                    setSerial("");
                    setPurchased("");
                    onOpenChange(false);
                  },
                },
              )
            }
          >
            Add asset
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AssignDialog({
  asset,
  employees,
  onClose,
  actions,
}: {
  asset: AssetRow | null;
  employees: Employee[];
  onClose: () => void;
  actions: Actions;
}) {
  const [employeeId, setEmployeeId] = useState("");
  return (
    <Dialog open={!!asset} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Assign {asset?.name}</DialogTitle>
          <DialogDescription>Tag {asset?.tag}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          <Label htmlFor="asset-assignee">Employee</Label>
          <Select value={employeeId} onValueChange={setEmployeeId}>
            <SelectTrigger id="asset-assignee">
              <SelectValue placeholder="Choose an employee" />
            </SelectTrigger>
            <SelectContent>
              {employees
                .filter((e) => e.active)
                .map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!employeeId || actions.assign.isPending}
            onClick={() =>
              asset &&
              actions.assign.mutate(
                { data: { asset_id: asset.id, employee_id: employeeId } },
                {
                  onSuccess: () => {
                    setEmployeeId("");
                    onClose();
                  },
                },
              )
            }
          >
            Assign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function EndAssignmentDialog({
  asset,
  mode,
  onClose,
  actions,
}: {
  asset: AssetRow | null;
  mode: "return" | "recover";
  onClose: () => void;
  actions: Actions;
}) {
  const [condition, setCondition] = useState("");
  const [amount, setAmount] = useState("0");
  const holder = asset?.holder;
  const isReturn = mode === "return";
  return (
    <Dialog open={!!asset} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isReturn ? "Record return" : "Record recovery"}: {asset?.name}
          </DialogTitle>
          <DialogDescription>
            {isReturn
              ? `${holder?.employee_name} hands the asset back. It becomes available again.`
              : `${holder?.employee_name} does not return the asset. The amount recovered is deducted in the full and final settlement and the asset is marked lost.`}
          </DialogDescription>
        </DialogHeader>
        {isReturn ? (
          <div className="space-y-1">
            <Label htmlFor="asset-condition">Condition</Label>
            <Input
              id="asset-condition"
              value={condition}
              onChange={(e) => setCondition(e.target.value)}
              placeholder="Good, damaged, missing charger"
            />
          </div>
        ) : (
          <div className="space-y-1">
            <Label htmlFor="asset-amount">Recovered amount (₹)</Label>
            <Input
              id="asset-amount"
              type="number"
              min={0}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              !holder || actions.giveBack.isPending || actions.recover.isPending
            }
            onClick={() => {
              if (!holder) return;
              const done = { onSuccess: onClose };
              if (isReturn) {
                actions.giveBack.mutate(
                  {
                    data: {
                      assignment_id: holder.assignment_id,
                      returned_condition: condition,
                    },
                  },
                  done,
                );
              } else {
                actions.recover.mutate(
                  {
                    data: {
                      assignment_id: holder.assignment_id,
                      recovered_value: amount,
                    },
                  },
                  done,
                );
              }
            }}
          >
            {isReturn ? "Record return" : "Record recovery"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
