// Older rows and drawer links include the pillar folder.
export const taskSlug = (id: string) => id.slice(id.lastIndexOf("/") + 1);
