begin;
insert into workspaces(id,name) values ('00000000-0000-4000-8000-000000000001','HYDRA') on conflict do nothing;
insert into channels(id,workspace_id,slug,name,niche,editorial_profile) values ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','empire-files','Empire Files','Negócios e economia invisível','{"target_minutes":"8–10","narration":"en-US"}') on conflict do nothing;
insert into topics(workspace_id,channel_id,code,title,angle,priority,pilot,origin) values
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-001','Why Airports Make So Much Money From Parking','Investigate airport parking and non-aeronautical revenue using airport financial reports and civil aviation authorities. Verify the title premise.',7,true,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-002','The Hidden Business Behind Hotel Breakfasts','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-003','Why Costco Wants You to Buy a Membership','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-004','The Billion-Dollar Business of Shipping Containers','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-005','Why Printer Ink Is So Expensive','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-006','How Dollar Stores Actually Make Money','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-007','Why Airlines Sell More Tickets Than Seats','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-008','The Economics of Laundromats','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-009','Why Supermarkets Put Milk at the Back','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-010','The Business Behind Airport Duty-Free Stores','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-011','How Fast Food Franchises Really Work','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-012','The Hidden Economy of Vending Machines','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-013','Why Movie Theaters Depend on Popcorn','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-014','The Business of Returning Online Purchases','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-015','Why Subscription Businesses Love Forgotten Accounts','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-016','How Cruise Ships Make Their Money','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-017','The Rise and Fall of WeWork','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-018','What Really Happened to BlackBerry','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-019','Why Toys R Us Collapsed','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-020','How Kodak Lost Its Advantage','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-021','The Economics of Self-Storage','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-022','Why Luxury Brands Destroy Unsold Products','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-023','The Business Behind Bottled Water','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-024','How Gas Stations Really Make Money','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','EF-025','The Hidden Business of Commercial Waste','',0,false,'seed')
on conflict(workspace_id,code) do nothing;
insert into channels(id,workspace_id,slug,name,niche,editorial_profile) values ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','beyond-scale','Beyond Scale','Engenharia e infraestrutura invisível','{"target_minutes":"8–10","narration":"en-US"}') on conflict do nothing;
insert into topics(workspace_id,channel_id,code,title,angle,priority,pilot,origin) values
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-001','How Cities Get Water to the Top of Skyscrapers','Investigate pressure, pumping, reservoirs and building water distribution using technical hydraulics sources. Plan original diagrams.',7,true,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-002','How Underwater Tunnels Stay Dry','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-003','Why Airports Need So Much Land','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-004','What Happens When a Power Grid Fails','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-005','How Cargo Ships Carry Thousands of Containers','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-006','Why Building a Subway Is So Expensive','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-007','How Data Centers Keep Their Servers Cool','',7,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-008','How Cities Handle Millions of Tons of Sewage','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-009','Why Bridges Move Without Breaking','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-010','How Underground Gas Storage Works','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-011','The Engineering Behind Modern Elevators','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-012','How Airports Move Millions of Bags','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-013','Why High-Speed Rail Is So Hard to Build','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-014','How Desalination Plants Create Drinking Water','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-015','The Engineering Behind Offshore Wind Farms','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-016','How Giant Cranes Build Themselves','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-017','Why Concrete Cracks and How Engineers Stop It','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-018','How Container Ports Operate Around the Clock','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-019','Why Some Megaprojects Are Never Finished','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-020','How Underground Electrical Networks Work','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-021','How Massive Dams Control Rivers','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-022','Why Road Tunnels Need Ventilation','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-023','How Factories Make Billions of Aluminum Cans','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-024','The Engineering Behind Cold Chain Logistics','',0,false,'seed'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','BS-025','How Internet Cables Cross the Ocean','',0,false,'seed')
on conflict(workspace_id,code) do nothing;
commit;
