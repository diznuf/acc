"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/header"
import { useAuth } from "@/components/auth-provider"
import {
  listUsers,
  createUser,
  updateUser,
  listRoles,
  createRole,
  updateRole,
  type ManagedUser,
  type ManagedRole,
} from "@/lib/users"
import type { Role } from "@/lib/types"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { toast } from "@/components/ui/use-toast"
import { RefreshCw, UserPlus, Save, ShieldCheck, PlusSquare, Shield } from "lucide-react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

type RoleEditState = { label: string; capabilities: Set<string> }

const CAPABILITY_OPTIONS: { id: string; label: string }[] = [
  { id: "orders:read", label: "Commandes (lecture)" },
  { id: "orders:create", label: "Commandes (création)" },
  { id: "orders:edit-items", label: "Commandes (modifier lignes)" },
  { id: "orders:edit-rdv", label: "Commandes (éditer RDV / restitution)" },
  { id: "orders:mark-delivered", label: "Commandes (marquer livré + stock)" },
  { id: "orders:edit-service-status", label: "Commandes (statut service / remarques)" },
  { id: "orders:edit-delivery", label: "Commandes (livraison/VIN)" },
  { id: "orders:delete", label: "Commandes (suppression)" },
  { id: "orders:archive", label: "Commandes (archiver/restaurer)" },
  { id: "payments:add", label: "Paiements (ajouter)" },
  { id: "payments:edit", label: "Paiements (corriger/remplacer)" },
  { id: "stock:read", label: "Stock (lecture)" },
  { id: "stock:write", label: "Stock (entrée)" },
  { id: "accounting:read", label: "Comptabilité (accès page)" },
  { id: "accounting:financials", label: "Comptabilité (CA / COGS / cash)" },
  { id: "accounting:profit", label: "Comptabilité (marge / profit)" },
  { id: "kpi:view", label: "KPIs (vue générale)" },
  { id: "kpi:financials", label: "KPIs (CA / cash / AOV)" },
  { id: "kpi:profit", label: "KPIs (profit / marge)" },
  { id: "accessories:write", label: "Catalogue accessoires (écriture)" },
  { id: "users:manage", label: "Gestion utilisateurs" },
  { id: "roles:manage", label: "Gestion rôles" },
]

export default function UsersPage() {
  const router = useRouter()
  const { user, isAuthenticated, isLoading } = useAuth()

  const [users, setUsers] = useState<ManagedUser[]>([])
  const [roles, setRoles] = useState<ManagedRole[]>([])
  const [roleEdits, setRoleEdits] = useState<Record<string, RoleEditState>>({})
  const [userEdits, setUserEdits] = useState<Record<string, { username: string; password: string; role: string; permissions: string }>>({})

  const [loading, setLoading] = useState(true)
  const [loadingRoles, setLoadingRoles] = useState(true)
  const [savingUserId, setSavingUserId] = useState<string | null>(null)
  const [savingRoleName, setSavingRoleName] = useState<string | null>(null)

  const [createForm, setCreateForm] = useState({
    username: "",
    password: "",
    role: "" as Role | string,
    permissions: "",
  })
  const [creatingUser, setCreatingUser] = useState(false)

  const [createRoleForm, setCreateRoleForm] = useState({
    name: "",
    label: "",
    capabilities: new Set<string>(),
  })
  const [creatingRole, setCreatingRole] = useState(false)
  const [userSearch, setUserSearch] = useState("")
  const [roleSearch, setRoleSearch] = useState("")

  const isSuperAdmin = user?.role === "super-admin"

  const hydrateRoleEdits = (list: ManagedRole[]) => {
    const next: Record<string, RoleEditState> = {}
    list.forEach((r) => {
      next[r.name] = { label: r.label || r.name, capabilities: new Set(r.capabilities || []) }
    })
    setRoleEdits(next)
  }

  const loadRoles = async () => {
    setLoadingRoles(true)
    try {
      const data = await listRoles()
      setRoles(data)
      hydrateRoleEdits(data)
      if (!createForm.role && data.length) {
        setCreateForm((s) => ({ ...s, role: data[0].name as Role }))
      }
    } catch (e: any) {
      toast({ title: "Erreur", description: e?.message || "Impossible de charger les rôles" })
    } finally {
      setLoadingRoles(false)
    }
  }

  const loadUsers = async () => {
    setLoading(true)
    try {
      const data = await listUsers()
      setUsers(data)
      const edits: Record<string, { username: string; password: string; role: string; permissions: string }> = {}
      data.forEach((u) => {
        edits[u.id] = {
          username: u.username || u.email,
          password: "",
          role: u.role,
          permissions: (u.permissions || []).join(", "),
        }
      })
      setUserEdits(edits)
    } catch (e: any) {
      toast({ title: "Erreur", description: e?.message || "Impossible de charger les utilisateurs" })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (isLoading) return
    if (!isAuthenticated || !isSuperAdmin) {
      toast({ title: "Accès refusé", description: "Réservé aux super admins." })
      router.replace("/")
      return
    }
    loadRoles()
    loadUsers()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, isLoading, isSuperAdmin])

  const roleOptions = useMemo(() => roles.map((r) => ({ value: r.name, label: r.label || r.name })), [roles])
  const filteredUsers = useMemo(() => {
    const term = userSearch.trim().toLowerCase()
    if (!term) return users
    return users.filter((u) => {
      const haystack = [
        u.username,
        u.email,
        u.role,
        ...(u.permissions || []),
        ...(u.capabilities || []),
      ].join(" ").toLowerCase()
      return haystack.includes(term)
    })
  }, [users, userSearch])

  const filteredRoles = useMemo(() => {
    const term = roleSearch.trim().toLowerCase()
    if (!term) return roles
    return roles.filter((r) => {
      const haystack = [r.name, r.label, ...(r.capabilities || [])].join(" ").toLowerCase()
      return haystack.includes(term)
    })
  }, [roles, roleSearch])

  const toggleCreateRoleCap = (id: string) => {
    setCreateRoleForm((prev) => {
      const caps = new Set(prev.capabilities)
      caps.has(id) ? caps.delete(id) : caps.add(id)
      return { ...prev, capabilities: caps }
    })
  }

  const toggleRoleCap = (roleName: string, cap: string) => {
    setRoleEdits((prev) => {
      const current = prev[roleName] || { label: roleName, capabilities: new Set<string>() }
      const caps = new Set(current.capabilities)
      caps.has(cap) ? caps.delete(cap) : caps.add(cap)
      return { ...prev, [roleName]: { ...current, capabilities: caps } }
    })
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!createForm.username || !createForm.password || !createForm.role) {
      toast({ title: "Champs requis", description: "Identifiant, mot de passe et rôle sont obligatoires." })
      return
    }
    setCreatingUser(true)
    try {
      await createUser({
        username: createForm.username.trim(),
        password: createForm.password,
        role: createForm.role as Role,
        permissions: createForm.permissions ? createForm.permissions.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
      })
      toast({ title: "Utilisateur créé", description: createForm.username })
      setCreateForm({ username: "", password: "", role: createForm.role, permissions: "" })
      await loadUsers()
    } catch (e: any) {
      toast({ title: "Erreur", description: e?.message || "Impossible de créer l'utilisateur" })
    } finally {
      setCreatingUser(false)
    }
  }

  const handleUpdateUser = async (u: ManagedUser, edit: { username?: string; password?: string; role?: string; permissions?: string }) => {
    setSavingUserId(u.id)
    try {
      await updateUser(u.id, {
        username: edit.username && edit.username !== u.username ? edit.username : undefined,
        password: edit.password || undefined,
        role: (edit.role as Role) || u.role,
        permissions: edit.permissions
          ? edit.permissions.split(",").map((s) => s.trim()).filter(Boolean)
          : edit.permissions === "" ? [] : undefined,
      })
      toast({ title: "Utilisateur mis à jour", description: u.username || u.email })
      await loadUsers()
    } catch (e: any) {
      toast({ title: "Erreur", description: e?.message || "Mise à jour impossible" })
    } finally {
      setSavingUserId(null)
    }
  }

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!createRoleForm.name) {
      toast({ title: "Nom requis", description: "Choisissez un nom de rôle unique." })
      return
    }
    setCreatingRole(true)
    try {
      await createRole({
        name: createRoleForm.name.trim(),
        label: createRoleForm.label.trim() || createRoleForm.name.trim(),
        capabilities: Array.from(createRoleForm.capabilities),
      })
      toast({ title: "Rôle créé", description: createRoleForm.name })
      setCreateRoleForm({ name: "", label: "", capabilities: new Set() })
      await loadRoles()
    } catch (e: any) {
      toast({ title: "Erreur", description: e?.message || "Impossible de créer le rôle" })
    } finally {
      setCreatingRole(false)
    }
  }

  const handleSaveRole = async (roleName: string) => {
    const edit = roleEdits[roleName]
    if (!edit) return
    setSavingRoleName(roleName)
    try {
      await updateRole(roleName, { label: edit.label, capabilities: Array.from(edit.capabilities) })
      toast({ title: "Rôle mis à jour", description: roleName })
      await loadRoles()
    } catch (e: any) {
      toast({ title: "Erreur", description: e?.message || "Impossible de mettre à jour le rôle" })
    } finally {
      setSavingRoleName(null)
    }
  }

  if (isLoading || loadingRoles) {
    return (
      <div className="min-h-screen flex items-center justify-center text-muted-foreground">
        Chargement...
      </div>
    )
  }

  if (!isAuthenticated || !isSuperAdmin) return null

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 py-8 space-y-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-3xl font-bold flex items-center gap-2">
              <ShieldCheck className="h-6 w-6 text-primary" />
              Administration des utilisateurs & rôles
            </h1>
            <p className="text-muted-foreground">
              Créez des rôles (capabilités) puis assignez-les aux utilisateurs.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Card className="shadow-none border-muted">
              <CardContent className="px-4 py-2 flex gap-4 items-center">
                <div className="space-y-0.5">
                  <div className="text-xs text-muted-foreground">Utilisateurs</div>
                  <div className="text-lg font-semibold">{users.length}</div>
                </div>
                <Separator orientation="vertical" />
                <div className="space-y-0.5">
                  <div className="text-xs text-muted-foreground">Rôles</div>
                  <div className="text-lg font-semibold">{roles.length}</div>
                </div>
              </CardContent>
            </Card>
            <Button variant="outline" onClick={() => { loadUsers(); loadRoles(); }} disabled={loading || loadingRoles}>
              <RefreshCw className="h-4 w-4 mr-2" />
              Rafraîchir
            </Button>
          </div>
        </div>

        <Tabs defaultValue="users">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList>
              <TabsTrigger value="users">Utilisateurs</TabsTrigger>
              <TabsTrigger value="roles">Rôles</TabsTrigger>
            </TabsList>
            <div className="text-sm text-muted-foreground">
              Onglets + filtres pour réduire le scroll.
            </div>
          </div>

          <TabsContent value="users" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <Card className="lg:col-span-1">
                <CardHeader>
                  <CardTitle>Créer un utilisateur</CardTitle>
                </CardHeader>
                <CardContent>
                  <form className="space-y-3" onSubmit={handleCreateUser}>
                    <div className="space-y-1">
                      <Label>Identifiant</Label>
                      <Input
                        value={createForm.username}
                        onChange={(e) => setCreateForm((s) => ({ ...s, username: e.target.value }))}
                        placeholder="admin"
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Mot de passe</Label>
                      <Input
                        type="password"
                        value={createForm.password}
                        onChange={(e) => setCreateForm((s) => ({ ...s, password: e.target.value }))}
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Rôle</Label>
                      <Select
                        value={createForm.role}
                        onValueChange={(v) => setCreateForm((s) => ({ ...s, role: v }))}
                      >
                        <SelectTrigger><SelectValue placeholder="Choisir un rôle" /></SelectTrigger>
                        <SelectContent>
                          {roleOptions.map((r) => (
                            <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Permissions supplémentaires (optionnel)</Label>
                      <Input
                        placeholder="ex: stock:read, accounting:financials"
                        value={createForm.permissions}
                        onChange={(e) => setCreateForm((s) => ({ ...s, permissions: e.target.value }))}
                      />
                      <p className="text-xs text-muted-foreground">Liste séparée par des virgules, appliquée en plus du rôle.</p>
                    </div>
                    <Button type="submit" className="w-full" disabled={creatingUser || !createForm.role}>
                      {creatingUser ? "Création..." : (
                        <>
                          <UserPlus className="h-4 w-4 mr-2" />
                          Créer
                        </>
                      )}
                    </Button>
                  </form>
                </CardContent>
              </Card>

              <Card className="lg:col-span-2">
                <CardHeader className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-3">
                    <CardTitle>Utilisateurs</CardTitle>
                    <Badge variant="secondary">{filteredUsers.length} / {users.length} comptes</Badge>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Filtrer par identifiant, rôle ou capacité..."
                      className="w-full md:w-72"
                    />
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {loading ? (
                    <p className="text-sm text-muted-foreground">Chargement...</p>
                  ) : filteredUsers.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Aucun utilisateur ne correspond à ce filtre.</p>
                  ) : (
                    <div className="space-y-4">
                      {filteredUsers.map((u) => {
                        const edit = userEdits[u.id] || {
                          username: u.username || u.email,
                          password: "",
                          role: u.role,
                          permissions: (u.permissions || []).join(", "),
                        }
                        return (
                          <div key={u.id} className="border rounded-lg p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <div className="font-medium">{u.username || u.email}</div>
                                <Badge variant="secondary">{u.role}</Badge>
                              </div>
                              <div className="text-xs text-muted-foreground">
                                Créé le {u.createdAt ? new Date(u.createdAt).toLocaleString("fr-DZ") : "—"}
                              </div>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                              <div className="space-y-1">
                                <Label>Identifiant</Label>
                                <Input
                                  value={edit.username}
                                  onChange={(e) => setUserEdits((prev) => ({ ...prev, [u.id]: { ...edit, username: e.target.value } }))}
                                />
                              </div>
                              <div className="space-y-1">
                                <Label>Nouveau mot de passe</Label>
                                <Input
                                  type="password"
                                  value={edit.password}
                                  placeholder="Laisser vide pour conserver"
                                  onChange={(e) => setUserEdits((prev) => ({ ...prev, [u.id]: { ...edit, password: e.target.value } }))}
                                />
                              </div>
                              <div className="space-y-1">
                                <Label>Rôle</Label>
                                <Select
                                  value={edit.role}
                                  onValueChange={(v) => setUserEdits((prev) => ({ ...prev, [u.id]: { ...edit, role: v } }))}
                                >
                                  <SelectTrigger><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    {roleOptions.map((r) => (
                                      <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="space-y-1">
                                <Label>Permissions supplémentaires</Label>
                                <Input
                                  value={edit.permissions}
                                  onChange={(e) => setUserEdits((prev) => ({ ...prev, [u.id]: { ...edit, permissions: e.target.value } }))}
                                />
                                <p className="text-xs text-muted-foreground">Liste séparée par des virgules.</p>
                              </div>
                            </div>
                            <details className="rounded-md border bg-muted/30 p-3">
                              <summary className="text-sm font-medium cursor-pointer">Capacités attribuées ({u.capabilities?.length || 0})</summary>
                              <div className="mt-2 flex flex-wrap gap-2">
                                {(u.capabilities || []).map((c) => (
                                  <Badge key={c} variant="outline">{c}</Badge>
                                ))}
                              </div>
                            </details>
                            <div className="flex justify-end">
                              <Button
                                size="sm"
                                onClick={() => handleUpdateUser(u, edit)}
                                disabled={savingUserId === u.id}
                              >
                                {savingUserId === u.id ? "Enregistrement..." : (
                                  <>
                                    <Save className="h-4 w-4 mr-2" />
                                    Mettre à jour
                                  </>
                                )}
                              </Button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="roles" className="space-y-6">
            <Card>
              <CardHeader className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                <CardTitle>Rôles & capacités</CardTitle>
                <Input
                  value={roleSearch}
                  onChange={(e) => setRoleSearch(e.target.value)}
                  placeholder="Filtrer les rôles ou capacités..."
                  className="md:w-72"
                />
              </CardHeader>
              <CardContent className="space-y-6">
                <form className="space-y-3" onSubmit={handleCreateRole}>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <Label>Nom (unique)</Label>
                      <Input value={createRoleForm.name} onChange={(e) => setCreateRoleForm((s) => ({ ...s, name: e.target.value }))} required />
                    </div>
                    <div className="space-y-1">
                      <Label>Label</Label>
                      <Input value={createRoleForm.label} onChange={(e) => setCreateRoleForm((s) => ({ ...s, label: e.target.value }))} />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Capacités</Label>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      {CAPABILITY_OPTIONS.map((c) => (
                        <label key={c.id} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={createRoleForm.capabilities.has(c.id)}
                            onChange={() => toggleCreateRoleCap(c.id)}
                          />
                          {c.label}
                        </label>
                      ))}
                    </div>
                  </div>
                  <Button type="submit" variant="outline" disabled={creatingRole}>
                    {creatingRole ? "Création..." : (
                      <>
                        <PlusSquare className="h-4 w-4 mr-2" />
                        Créer un rôle
                      </>
                    )}
                  </Button>
                </form>

                <Separator />

                <div className="space-y-4">
                  {filteredRoles.map((r) => {
                    const edit = roleEdits[r.name] || { label: r.label || r.name, capabilities: new Set<string>() }
                    return (
                      <div key={r.name} className="border rounded-lg p-4 space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <Shield className="h-4 w-4 text-muted-foreground" />
                            <div>
                              <div className="font-medium">{r.name}</div>
                              <div className="text-sm text-muted-foreground">Créé le {r.createdAt ? new Date(r.createdAt).toLocaleString("fr-DZ") : "—"}</div>
                            </div>
                          </div>
                          <div className="text-sm text-muted-foreground">Capacités: {r.capabilities.length}</div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label>Label</Label>
                            <Input value={edit.label} onChange={(e) => setRoleEdits((prev) => ({
                              ...prev,
                              [r.name]: { ...edit, label: e.target.value },
                            }))} />
                          </div>
                          <div className="space-y-1">
                            <Label>Capacités</Label>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                              {CAPABILITY_OPTIONS.map((c) => (
                                <label key={c.id} className="flex items-center gap-2 text-sm">
                                  <input
                                    type="checkbox"
                                    checked={edit.capabilities.has(c.id)}
                                    onChange={() => toggleRoleCap(r.name, c.id)}
                                  />
                                  {c.label}
                                </label>
                              ))}
                            </div>
                          </div>
                        </div>
                        <details className="rounded-md border bg-muted/30 p-3">
                          <summary className="text-sm font-medium cursor-pointer">Capacités sélectionnées ({edit.capabilities.size})</summary>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {Array.from(edit.capabilities).map((c) => (
                              <Badge key={c} variant="secondary">{c}</Badge>
                            ))}
                          </div>
                        </details>
                        <div className="flex justify-end">
                          <Button size="sm" onClick={() => handleSaveRole(r.name)} disabled={savingRoleName === r.name}>
                            {savingRoleName === r.name ? "Enregistrement..." : (
                              <>
                                <Save className="h-4 w-4 mr-2" />
                                Enregistrer le rôle
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  )
}
